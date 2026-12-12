import Foundation

enum BookProblem: String, Error, Codable {
    case invalid, denied, noLibraries, expired, unreachable, storage
}

/// Accept an origin only. The server never supplies a URL to which we forward credentials.
struct BookOrigin: Codable, Equatable {
    private let url: URL
    var address: String { url.absoluteString }

    init(from decoder: Decoder) throws {
        let text = try decoder.singleValueContainer().decode(String.self)
        guard let origin = BookOrigin(text) else { throw BookProblem.invalid }
        self = origin
    }

    func encode(to encoder: Encoder) throws {
        var container = encoder.singleValueContainer()
        try container.encode(address)
    }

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
        self.url = url
    }

    func request(_ path: String) throws -> URLRequest {
        guard path.hasPrefix("/"), !path.hasPrefix("//"), !path.contains(".."), !path.contains("\\"),
              let url = URL(string: address + path), url.fragment == nil,
              url.scheme == "https", url.host == self.url.host, url.port == self.url.port,
              url.user == nil, url.password == nil else { throw BookProblem.invalid }
        return URLRequest(url: url)
    }
}

/// Even a 307 can repeat the login body. Ask the listener for the final HTTPS origin instead.
class BookRedirects: NSObject, URLSessionTaskDelegate, @unchecked Sendable {
    // Subclasses handling streamed bytes must receive the task completion too.
    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {}

    func urlSession(_ session: URLSession, task: URLSessionTask,
                    willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest,
                    completionHandler: @escaping (URLRequest?) -> Void) {
        completionHandler(nil)
    }
}

struct BookTransport {
    let send: (URLRequest) async throws -> (Int, Data)
    let cancel: () -> Void

    static func configuration() -> URLSessionConfiguration {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.urlCache = nil
        configuration.httpCookieStorage = nil
        configuration.urlCredentialStorage = nil
        return configuration
    }

    static func ephemeral() -> Self {
        let session = URLSession(configuration: configuration(), delegate: BookRedirects(), delegateQueue: nil)
        return Self(send: { request in
            let (data, reply) = try await session.data(for: request)
            guard let http = reply as? HTTPURLResponse else { throw BookProblem.unreachable }
            return (http.statusCode, data)
        }, cancel: { session.invalidateAndCancel() })
    }
}
