import Foundation

enum BookProblem: String, Error, Codable {
    case invalid, denied, noLibraries, expired, unreachable, storage
}

/// Accept an origin only. The server never supplies a URL to which we forward credentials.
struct BookOrigin {
    let address: String

    init?(_ text: String) {
        guard var parts = URLComponents(string: text.trimmingCharacters(in: .whitespacesAndNewlines)),
              parts.scheme?.lowercased() == "https", let host = parts.host, !host.isEmpty,
              parts.user == nil, parts.password == nil, parts.query == nil, parts.fragment == nil,
              parts.path.isEmpty || parts.path == "/", (1...65535).contains(parts.port ?? 443) else { return nil }
        parts.scheme = "https"
        parts.host = host.lowercased()
        parts.path = ""
        if parts.port == 443 { parts.port = nil }
        guard let url = parts.url else { return nil }
        address = url.absoluteString
    }

    func request(_ path: String) throws -> URLRequest {
        guard path.hasPrefix("/"), !path.hasPrefix("//"), !path.contains(".."), !path.contains("\\"),
              let url = URL(string: address + path), url.fragment == nil,
              let base = URL(string: address), url.scheme == "https", url.host == base.host, url.port == base.port,
              url.user == nil, url.password == nil else { throw BookProblem.invalid }
        return URLRequest(url: url)
    }
}

/// Even a 307 can repeat the login body. Ask the listener for the final HTTPS origin instead.
final class BookRedirects: NSObject, URLSessionTaskDelegate {
    func urlSession(_ session: URLSession, task: URLSessionTask,
                    willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest,
                    completionHandler: @escaping (URLRequest?) -> Void) {
        completionHandler(nil)
    }
}

struct BookTransport {
    let send: (URLRequest) async throws -> (Int, Data)
    let cancel: () -> Void

    static func ephemeral() -> Self {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.urlCache = nil
        configuration.httpCookieStorage = nil
        configuration.urlCredentialStorage = nil
        let session = URLSession(configuration: configuration, delegate: BookRedirects(), delegateQueue: nil)
        return Self(send: { request in
            let (data, reply) = try await session.data(for: request)
            guard let http = reply as? HTTPURLResponse else { throw BookProblem.unreachable }
            return (http.statusCode, data)
        }, cancel: { session.invalidateAndCancel() })
    }
}
