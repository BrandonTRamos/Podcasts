import Foundation

struct ExpiredBookToken: Error {}
struct InterruptedBookRead: Error { let prefix: Data }

/// Serial URLSession delegate callbacks own each transfer after registration.
final class BookRangeSession {
    private let delegate = RangeDelegate()
    private let session: URLSession

    typealias SessionFactory = (URLSessionConfiguration, URLSessionDataDelegate) -> URLSession

    static func makeSession(_ configuration: URLSessionConfiguration, _ delegate: URLSessionDataDelegate) -> URLSession {
        URLSession(configuration: configuration, delegate: delegate, delegateQueue: nil)
    }

    init(makeSession: SessionFactory) {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.urlCache = nil
        configuration.httpCookieStorage = nil
        configuration.urlCredentialStorage = nil
        configuration.timeoutIntervalForRequest = 15
        session = makeSession(configuration, delegate)
    }

    deinit { cancel() }

    func cancel() { session.invalidateAndCancel() }

    func read(_ request: URLRequest, range: Range<Int64>, length: Int64,
              isolation: isolated (any Actor)? = #isolation) async throws -> Data {
        let task = session.dataTask(with: request)
        return try await withTaskCancellationHandler {
            try await withCheckedThrowingContinuation { continuation in
                delegate.start(task, range: range, length: length, continuation: continuation)
            }
        } onCancel: { task.cancel() }
    }
}

private final class RangeDelegate: NSObject, URLSessionDataDelegate, @unchecked Sendable {
    private final class Transfer {
        let range: Range<Int64>
        let length: Int64
        let continuation: CheckedContinuation<Data, Error>
        var data = Data()

        init(_ range: Range<Int64>, _ length: Int64, _ continuation: CheckedContinuation<Data, Error>) {
            self.range = range
            self.length = length
            self.continuation = continuation
        }
    }

    private let lock = NSLock()
    private var reads: [Int: Transfer] = [:]

    func start(_ task: URLSessionDataTask, range: Range<Int64>, length: Int64,
               continuation: CheckedContinuation<Data, Error>) {
        lock.withLock {
            if Task.isCancelled {
                continuation.resume(throwing: CancellationError())
            } else {
                reads[task.taskIdentifier] = Transfer(range, length, continuation)
            }
        }
        task.resume()
    }

    func urlSession(_ session: URLSession, task: URLSessionTask,
                    willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest,
                    completionHandler: @escaping (URLRequest?) -> Void) {
        completionHandler(nil)
    }

    private func reject(_ task: URLSessionTask, _ error: Error) {
        let read = lock.withLock { reads.removeValue(forKey: task.taskIdentifier) }
        task.cancel()
        read?.continuation.resume(throwing: error)
    }

    func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive response: URLResponse,
                    completionHandler: @escaping (URLSession.ResponseDisposition) -> Void) {
        guard let read = lock.withLock({ reads[dataTask.taskIdentifier] }),
              let http = response as? HTTPURLResponse else {
            reject(dataTask, BookStreamError.range)
            return completionHandler(.cancel)
        }
        if http.statusCode >= 500 {
            reject(dataTask, InterruptedBookRead(prefix: Data()))
            return completionHandler(.cancel)
        }
        if http.statusCode == 403 {
            reject(dataTask, BookStreamError.reconnect)
            return completionHandler(.cancel)
        }
        if http.statusCode == 401 {
            reject(dataTask, ExpiredBookToken())
            return completionHandler(.cancel)
        }
        let range = read.range
        let expected = "bytes \(range.lowerBound)-\(range.upperBound - 1)/\(read.length)"
        guard http.statusCode == 206,
              http.value(forHTTPHeaderField: "Content-Range")?.lowercased() == expected,
              http.value(forHTTPHeaderField: "Content-Length") == String(range.count),
              (http.value(forHTTPHeaderField: "Content-Encoding") ?? "identity").lowercased() == "identity" else {
            reject(dataTask, BookStreamError.range)
            return completionHandler(.cancel)
        }
        completionHandler(.allow)
    }

    func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
        let read = lock.withLock { reads[dataTask.taskIdentifier] }
        guard let read else { return }
        guard data.count <= read.range.count - read.data.count else {
            reject(dataTask, BookStreamError.range)
            return
        }
        read.data.append(data)
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        guard let read = lock.withLock({ reads.removeValue(forKey: task.taskIdentifier) }) else { return }
        if (error as? URLError)?.code == .cancelled {
            read.continuation.resume(throwing: CancellationError())
        } else if error != nil {
            read.continuation.resume(throwing: InterruptedBookRead(prefix: read.data))
        } else if read.data.count != read.range.count {
            read.continuation.resume(throwing: BookStreamError.range)
        } else {
            read.continuation.resume(returning: read.data)
        }
    }
}
