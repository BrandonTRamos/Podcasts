import Foundation

/// An HTTP byte range (`bytes=start-end` or open-ended `bytes=start-`).
struct HTTPByteRange: Equatable, Sendable {
    let start: Int64
    let end: Int64?

    init(start: Int64, end: Int64? = nil) {
        self.start = max(start, 0)
        if let end {
            self.end = max(end, self.start)
        } else {
            self.end = nil
        }
    }

    var headerValue: String {
        if let end {
            return "bytes=\(start)-\(end)"
        }
        return "bytes=\(start)-"
    }
}

/// Parsed HTTP `Content-Range` response header (e.g. `bytes 100-199/1000` or `bytes 100-199/*`).
struct HTTPContentRange: Equatable, Sendable {
    let start: Int64
    let end: Int64
    let totalLength: Int64?

    static func parse(_ rawHeader: String?) -> HTTPContentRange? {
        guard let rawHeader else { return nil }
        let trimmed = rawHeader.trimmingCharacters(in: .whitespacesAndNewlines)
        guard trimmed.lowercased().hasPrefix("bytes ") else { return nil }
        let rest = trimmed.dropFirst(6).trimmingCharacters(in: .whitespaces)
        let slashParts = rest.split(separator: "/", maxSplits: 1, omittingEmptySubsequences: false)
        guard slashParts.count == 2 else { return nil }

        let rangePart = slashParts[0].trimmingCharacters(in: .whitespaces)
        let totalPart = slashParts[1].trimmingCharacters(in: .whitespaces)

        let totalLength: Int64?
        if totalPart == "*" {
            totalLength = nil
        } else if let parsedTotal = Int64(totalPart), parsedTotal >= 0 {
            totalLength = parsedTotal
        } else {
            return nil
        }

        let bounds = rangePart.split(separator: "-", maxSplits: 1, omittingEmptySubsequences: false)
        guard bounds.count == 2,
              let start = Int64(bounds[0].trimmingCharacters(in: .whitespaces)),
              let end = Int64(bounds[1].trimmingCharacters(in: .whitespaces)),
              start >= 0,
              end >= start else {
            return nil
        }
        if let totalLength, end >= totalLength {
            return nil
        }
        return HTTPContentRange(start: start, end: end, totalLength: totalLength)
    }
}

/// Sanitized HTTP request descriptor passed into `HTTPByteTransport`.
struct HTTPByteRequest: Equatable, Sendable {
    let url: URL
    let byteRange: HTTPByteRange?
    let ifRange: String?
    let acceptEncoding: String

    init(
        url: URL,
        byteRange: HTTPByteRange? = nil,
        ifRange: String? = nil,
        acceptEncoding: String = "identity"
    ) {
        self.url = url
        self.byteRange = byteRange
        self.ifRange = ifRange
        self.acceptEncoding = acceptEncoding
    }
}

/// Parsed HTTP response metadata delivered when response headers arrive.
struct HTTPByteResponse: Equatable, Sendable {
    let statusCode: Int
    let finalURL: URL
    let contentLength: Int64?
    let contentRange: HTTPContentRange?
    let acceptsRanges: Bool
    let contentType: String?
    let eTag: String?
    let lastModified: String?

    init(
        statusCode: Int,
        finalURL: URL,
        contentLength: Int64? = nil,
        contentRange: HTTPContentRange? = nil,
        acceptsRanges: Bool = false,
        contentType: String? = nil,
        eTag: String? = nil,
        lastModified: String? = nil
    ) {
        self.statusCode = statusCode
        self.finalURL = finalURL
        self.contentLength = contentLength
        self.contentRange = contentRange
        self.acceptsRanges = acceptsRanges
        self.contentType = Self.normalizeContentType(contentType)
        self.eTag = Self.normalizeHeaderValue(eTag)
        self.lastModified = Self.normalizeHeaderValue(lastModified)
    }

    /// Validator eligible for RFC 9110 `If-Range` (strong ETag preferred; weak ETags `W/...` are excluded,
    /// falling back to `Last-Modified`).
    var ifRangeValidator: String? {
        if let eTag, !eTag.isEmpty, !eTag.lowercased().hasPrefix("w/") {
            return eTag
        }
        if let lastModified, !lastModified.isEmpty {
            return lastModified
        }
        return nil
    }

    /// Total entity byte length when known from `Content-Range` (206) or `Content-Length` (200).
    var resolvedTotalLength: Int64? {
        if statusCode == 206 {
            return contentRange?.totalLength
        }
        if statusCode == 200 {
            return contentLength
        }
        return nil
    }

    static func from(_ response: HTTPURLResponse, fallbackURL: URL) -> HTTPByteResponse {
        let finalURL = response.url ?? fallbackURL
        let rawContentLength = response.value(forHTTPHeaderField: "Content-Length")
            .flatMap { Int64($0.trimmingCharacters(in: .whitespacesAndNewlines)) }
            .flatMap { $0 >= 0 ? $0 : nil }
        let expected = response.expectedContentLength >= 0 ? response.expectedContentLength : nil
        let contentLength = rawContentLength ?? expected

        let contentRange = HTTPContentRange.parse(response.value(forHTTPHeaderField: "Content-Range"))
        let acceptRangesHeader = response.value(forHTTPHeaderField: "Accept-Ranges")?.lowercased() ?? ""
        let acceptsRanges = acceptRangesHeader
            .split(separator: ",")
            .map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
            .contains("bytes") || (response.statusCode == 206 && contentRange != nil)

        return HTTPByteResponse(
            statusCode: response.statusCode,
            finalURL: finalURL,
            contentLength: contentLength,
            contentRange: contentRange,
            acceptsRanges: acceptsRanges,
            contentType: response.value(forHTTPHeaderField: "Content-Type"),
            eTag: response.value(forHTTPHeaderField: "ETag"),
            lastModified: response.value(forHTTPHeaderField: "Last-Modified")
        )
    }

    private static func normalizeContentType(_ raw: String?) -> String? {
        guard let raw else { return nil }
        let mime = raw.split(separator: ";", maxSplits: 1).first?
            .trimmingCharacters(in: .whitespacesAndNewlines)
            .lowercased()
        guard let mime, !mime.isEmpty else { return nil }
        return mime
    }

    private static func normalizeHeaderValue(_ raw: String?) -> String? {
        guard let raw else { return nil }
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        return trimmed.isEmpty ? nil : trimmed
    }
}

/// Handle to an in-flight streaming HTTP request that can be canceled immediately.
protocol HTTPByteTask: AnyObject, Sendable {
    func cancel()
}

/// Streaming callbacks delivered by `HTTPByteTransport` off the main actor.
struct HTTPByteTaskCallbacks: Sendable {
    let onResponse: @Sendable (HTTPByteResponse) -> Void
    let onData: @Sendable (Data) -> Void
    let onComplete: @Sendable (Error?) -> Void
}

/// Thin testable boundary over `URLSession` streaming data tasks.
///
/// Compiles on both macOS (`AppTests`) and iOS (`App`) with zero `UIKit`, `Capacitor`, or `AVAudioSession` imports.
protocol HTTPByteTransport: AnyObject, Sendable {
    func start(_ request: HTTPByteRequest, callbacks: HTTPByteTaskCallbacks) -> any HTTPByteTask
}

/// Production `HTTPByteTransport` built on an ephemeral `URLSession` that enforces `https` (including across
/// redirects), sends `Accept-Encoding: identity`, and strips URLs/headers from reported errors.
final class URLSessionHTTPByteTransport: NSObject, HTTPByteTransport, URLSessionDataDelegate, @unchecked Sendable {
    static let shared = URLSessionHTTPByteTransport()

    private struct ActiveTask {
        let originalRequest: HTTPByteRequest
        let callbacks: HTTPByteTaskCallbacks
        var rejectedError: Error?
    }

    private final class TaskHandle: HTTPByteTask, @unchecked Sendable {
        private let lock = NSLock()
        private var task: URLSessionDataTask?

        init(task: URLSessionDataTask?) {
            self.task = task
        }

        func cancel() {
            let current = lock.withLock { () -> URLSessionDataTask? in
                let t = task
                task = nil
                return t
            }
            current?.cancel()
        }
    }

    private let lock = NSLock()
    private let delegateDispatchQueue = DispatchQueue(
        label: "com.tincan.audio.http-byte-transport",
        qos: .userInitiated
    )
    private var _session: URLSession?
    private var activeTasks: [Int: ActiveTask] = [:]

    override init() {
        super.init()
    }

    private func resolvedSession() -> URLSession {
        lock.withLock {
            if let existing = _session {
                return existing
            }
            let config = URLSessionConfiguration.ephemeral
            config.requestCachePolicy = .reloadIgnoringLocalCacheData
            config.urlCache = nil
            config.httpShouldSetCookies = false
            config.waitsForConnectivity = false
            config.timeoutIntervalForRequest = 30
            config.timeoutIntervalForResource = 4 * 3600
            let opQueue = OperationQueue()
            opQueue.maxConcurrentOperationCount = 1
            opQueue.underlyingQueue = delegateDispatchQueue
            let created = URLSession(configuration: config, delegate: self, delegateQueue: opQueue)
            _session = created
            return created
        }
    }

    func start(_ request: HTTPByteRequest, callbacks: HTTPByteTaskCallbacks) -> any HTTPByteTask {
        guard Self.isHTTPS(request.url) else {
            delegateDispatchQueue.async {
                callbacks.onComplete(URLError(.appTransportSecurityRequiresSecureConnection))
            }
            return TaskHandle(task: nil)
        }

        var urlRequest = URLRequest(url: request.url)
        urlRequest.cachePolicy = .reloadIgnoringLocalCacheData
        urlRequest.setValue(request.acceptEncoding, forHTTPHeaderField: "Accept-Encoding")
        if let byteRange = request.byteRange {
            urlRequest.setValue(byteRange.headerValue, forHTTPHeaderField: "Range")
            if let ifRange = request.ifRange, !ifRange.isEmpty {
                urlRequest.setValue(ifRange, forHTTPHeaderField: "If-Range")
            }
        }

        let dataTask = resolvedSession().dataTask(with: urlRequest)
        lock.withLock {
            activeTasks[dataTask.taskIdentifier] = ActiveTask(
                originalRequest: request,
                callbacks: callbacks,
                rejectedError: nil
            )
        }
        dataTask.resume()
        return TaskHandle(task: dataTask)
    }

    // MARK: - URLSessionDataDelegate

    func urlSession(
        _ session: URLSession,
        task: URLSessionTask,
        willPerformHTTPRedirection response: HTTPURLResponse,
        newRequest request: URLRequest,
        completionHandler: @escaping (URLRequest?) -> Void
    ) {
        guard let targetURL = request.url, Self.isHTTPS(targetURL) else {
            lock.withLock {
                activeTasks[task.taskIdentifier]?.rejectedError = URLError(.appTransportSecurityRequiresSecureConnection)
            }
            completionHandler(nil)
            task.cancel()
            return
        }

        let original = lock.withLock { activeTasks[task.taskIdentifier]?.originalRequest }
        var redirected = request
        redirected.cachePolicy = .reloadIgnoringLocalCacheData
        redirected.setValue(original?.acceptEncoding ?? "identity", forHTTPHeaderField: "Accept-Encoding")
        if let byteRange = original?.byteRange {
            redirected.setValue(byteRange.headerValue, forHTTPHeaderField: "Range")
            if let ifRange = original?.ifRange, !ifRange.isEmpty {
                redirected.setValue(ifRange, forHTTPHeaderField: "If-Range")
            }
        }
        completionHandler(redirected)
    }

    func urlSession(
        _ session: URLSession,
        dataTask: URLSessionDataTask,
        didReceive response: URLResponse,
        completionHandler: @escaping (URLSession.ResponseDisposition) -> Void
    ) {
        guard let active = lock.withLock({ activeTasks[dataTask.taskIdentifier] }) else {
            completionHandler(.cancel)
            return
        }
        guard let httpResponse = response as? HTTPURLResponse else {
            lock.withLock {
                activeTasks[dataTask.taskIdentifier]?.rejectedError = URLError(.badServerResponse)
            }
            completionHandler(.cancel)
            return
        }
        let parsed = HTTPByteResponse.from(httpResponse, fallbackURL: active.originalRequest.url)
        active.callbacks.onResponse(parsed)
        completionHandler(.allow)
    }

    func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
        guard !data.isEmpty, let callbacks = lock.withLock({ activeTasks[dataTask.taskIdentifier]?.callbacks }) else {
            return
        }
        callbacks.onData(data)
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        let active = lock.withLock { activeTasks.removeValue(forKey: task.taskIdentifier) }
        guard let active else { return }
        if let rejected = active.rejectedError {
            active.callbacks.onComplete(rejected)
            return
        }
        if let error {
            active.callbacks.onComplete(Self.sanitize(error))
        } else {
            active.callbacks.onComplete(nil)
        }
    }

    // MARK: - Helpers

    private static func isHTTPS(_ url: URL) -> Bool {
        url.scheme?.lowercased() == "https"
    }

    /// Strips URLs and headers from `NSError` userInfo so transport failures can never leak private feed URLs.
    private static func sanitize(_ error: Error) -> NSError {
        let nsError = error as NSError
        return NSError(domain: nsError.domain, code: nsError.code)
    }
}
