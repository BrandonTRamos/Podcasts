import Foundation
import Synchronization
import XCTest

/// Only the catalog and auth endpoints. Audio requests go through URLSession.
final class RecordingServer {
    let folder = URL.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    let host = UUID().uuidString.lowercased() + ".example"
    var format = "m4b"
    var length = 1_000_000
    var protected = false
    var count = 1
    var trackPath = "/api/items/book/file/42"
    var chapters = "null"

    var renew: () async throws -> (Int, Data) = { XCTFail("Unexpected renewal"); return (401, Data()) }
    var respond: (RecordingProtocol) -> Void = { _ in XCTFail("Unexpected range") }

    deinit {
        RecordingProtocol.remove(host)
        try? FileManager.default.removeItem(at: folder)
    }

    var saved: String?

    func connect(interruptAfterPrefix: Bool = false, downloads: BookDownloads? = nil) async throws -> (Audiobookshelf, String) {
        RecordingProtocol.install(host) { [weak self] in self?.respond($0) }
        let app = Audiobookshelf(owner: "first", folder: { _ in self.folder }, read: { _ in self.saved }, write: { _, value in self.saved = value }, transport: {
            BookTransport(send: { request in
                let body: String
                switch request.url?.path {
                case "/auth/refresh": return try await self.renew()
                case "/login": body = #"{"user":{"accessToken":"PRIVATE","refreshToken":"PRIVATE-r"}}"#
                case "/api/libraries": body = #"{"libraries":[{"id":"a","name":"A","mediaType":"book"}]}"#
                case "/api/libraries/a/items": body = #"{"total":1,"results":[{"libraryId":"a","id":"book"}]}"#
                case "/api/items/batch/get":
                    let codec = self.format == "mp3" ? "mp3" : "aac"
                    let file = #"{"metadata":{"ext":".\#(self.format)","size":\#(self.length)},"codec":"\#(codec)","isProtected":\#(self.protected)}"#
                    let files = Array(repeating: file, count: self.count).joined(separator: ",")
                    body = #"""
                    {"libraryItems":[{"id":"book","libraryId":"a","mediaType":"book","media":{"metadata":{"title":"Tone"},
                      "chapters":\#(self.chapters),
                      "tracks":[{"contentUrl":"\#(self.trackPath)"}],"audioFiles":[\#(files)]}}]}
                    """#
                default: XCTFail("Unexpected API or listening session"); throw URLError(.badURL)
                }
                return (200, Data(body.utf8))
            }, cancel: {})
        }, downloads: downloads, audioSession: { config, delegate in
            config.protocolClasses = [RecordingProtocol.self]
            let receiver: URLSessionDataDelegate = interruptAfterPrefix ? InterruptedResponse(delegate) : delegate
            return URLSession(configuration: config, delegate: receiver, delegateQueue: nil)
        })
        let shelf = await app.connect(address: "https://" + host, username: "test", password: "test") { $0.first }
        return (app, try XCTUnwrap(shelf.books.first?.id))
    }
}

final class BookStreamTests: XCTestCase {
    func testOnlySelectedUnprotectedSingleFileResolvesToADirectTrack() async throws {
        let server = RecordingServer()
        let (app, id) = try await server.connect()
        let track = try await app.stream(id: id, owner: "first")
        XCTAssertEqual(track.length, 1_000_000)
        XCTAssertEqual(track.format, "M4B")

        for problem in ["protected", "multiple", "foreign", "different item"] {
            let invalid = RecordingServer()
            switch problem {
            case "protected": invalid.protected = true
            case "multiple": invalid.count = 2
            case "foreign": invalid.trackPath = "https://elsewhere.example/api/items/book/file/42"
            default: invalid.trackPath = "/api/items/other/file/42"
            }
            let (books, key) = try await invalid.connect()
            do {
                _ = try await books.stream(id: key, owner: "first")
                XCTFail("Opened \(problem)")
            } catch { XCTAssertEqual(error as? BookStreamError, .unsupported) }
        }
    }
}

final class RecordingProtocol: URLProtocol {
    private static let lock = NSLock()
    private static var handlers: [String: (RecordingProtocol) -> Void] = [:]

    static func install(_ host: String, handler: @escaping (RecordingProtocol) -> Void) {
        lock.withLock { handlers[host] = handler }
    }

    static func remove(_ host: String) {
        lock.withLock { handlers[host] = nil }
    }

    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func startLoading() {
        let handler = Self.lock.withLock { Self.handlers[request.url?.host ?? ""] }
        guard let handler else {
            XCTFail("Sent audio to a different origin")
            return
        }
        XCTAssertEqual(request.url?.scheme, "https")
        XCTAssertEqual(request.url?.path, "/api/items/book/file/42")
        XCTAssertNil(request.url?.query)
        XCTAssertEqual(request.httpMethod, "GET")
        XCTAssertEqual(request.value(forHTTPHeaderField: "Accept-Encoding"), "identity")
        handler(self)
    }

    var onStop: (() -> Void)?
    override func stopLoading() { onStop?() }

    // Send enough body bytes for URLSession to deliver the response, then
    // keep the connection open. Rejecting a range must stop the transfer.
    func beginWholeFile(onStop: @escaping () -> Void) {
        self.onStop = onStop
        let response = HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil,
                                       headerFields: ["Content-Type": "audio/mp4", "Content-Length": "32768"])!
        client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: Data(count: 4096))
    }

    func reply(_ status: Int, _ fields: [String: String], _ bytes: Data, interrupted: Bool = false) {
        let response = HTTPURLResponse(url: request.url!, statusCode: status, httpVersion: nil, headerFields: fields)!
        client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: bytes)
        if interrupted {
            client?.urlProtocol(self, didFailWithError: URLError(.networkConnectionLost))
        } else {
            client?.urlProtocolDidFinishLoading(self)
        }
    }
}

extension BookStreamTests {
    func testReadsOnlyTheRequestedBytesWithAuthorization() async throws {
        let server = RecordingServer()
        server.respond = { call in
            XCTAssertEqual(call.request.value(forHTTPHeaderField: "Authorization"), "Bearer PRIVATE")
            XCTAssertEqual(call.request.value(forHTTPHeaderField: "Range"), "bytes=999997-999999")
            call.reply(206, ["Content-Range": "bytes 999997-999999/1000000", "Content-Length": "3"], Data([1, 2, 3]))
        }
        let (app, id) = try await server.connect()
        let stream = try await app.stream(id: id, owner: "first")
        let bytes = try await stream.read(999997..<1000000)
        XCTAssertEqual(bytes, Data([1, 2, 3]))
    }
}

extension BookStreamTests {
    func testRejectingAWholeFileCancelsTheUnfinishedTransferWhileTheShelfStaysConnected() async throws {
        let server = RecordingServer()
        server.length = 32768
        let stopped = expectation(description: "Rejected HTTP transfer stopped")
        server.respond = { call in call.beginWholeFile { stopped.fulfill() } }
        let (app, id) = try await server.connect()
        let stream = try await app.stream(id: id, owner: "first")
        do {
            _ = try await stream.read(5..<8)
            XCTFail("Accepted the whole recording instead of the requested range")
        } catch {
            XCTAssertEqual(error as? BookStreamError, .range)
        }
        await fulfillment(of: [stopped], timeout: 2)
        // A disconnect or deinit could otherwise cancel the transfer for us.
        let current = await app.current()
        XCTAssertEqual(current.books.first?.id, id)
    }

    func testRejectsWrongStatusOffsetsSizeEncodingAndBodyCount() async throws {
        let correct = "bytes 5-7/1000000"
        for (status, header, size, encoding, count) in [
            (200, correct, 3, "identity", 3), (307, correct, 3, "identity", 3),
            (206, "bytes 4-6/1000000", 3, "identity", 3), (206, "bytes 5-8/1000000", 3, "identity", 3),
            (206, "bytes 5-7/1000001", 3, "identity", 3), (206, "bytes 5-7/*", 3, "identity", 3),
            (206, correct, 2, "identity", 3), (206, correct, 3, "gzip", 3),
            (206, correct, 3, "identity", 4), (206, correct, 3, "identity", 2)
        ] {
            let server = RecordingServer()
            server.respond = { call in
                call.reply(status, ["Content-Range": header, "Content-Length": String(size), "Content-Encoding": encoding],
                           Data(repeating: 9, count: count))
            }
            let (app, id) = try await server.connect()
            let stream = try await app.stream(id: id, owner: "first")
            do {
                _ = try await stream.read(5..<8)
                XCTFail("Accepted inconsistent response")
            } catch { XCTAssertEqual(error as? BookStreamError, .range) }
        }
    }
}

extension BookStreamTests {
    func testConcurrentExpirySharesOneRenewalAndRetriesEachOffsetOnce() async throws {
        let server = RecordingServer()
        let renewal = expectation(description: "Refresh once")
        renewal.assertForOverFulfill = true
        let (expired, received) = AsyncStream<Void>.makeStream()
        server.renew = {
            renewal.fulfill()
            for await _ in expired.prefix(2) {}
            return (200, Data(#"{"user":{"accessToken":"NEW","refreshToken":"ROTATED"}}"#.utf8))
        }
        let rejected = expectation(description: "Two expired ranges")
        rejected.expectedFulfillmentCount = 2
        server.respond = { call in
            if call.request.value(forHTTPHeaderField: "Authorization") == "Bearer PRIVATE" {
                rejected.fulfill()
                received.yield(())
                call.reply(401, [:], Data())
                return
            }
            XCTAssertEqual(call.request.value(forHTTPHeaderField: "Authorization"), "Bearer NEW")
            let first = call.request.value(forHTTPHeaderField: "Range") == "bytes=5-7"
            call.reply(206, ["Content-Range": first ? "bytes 5-7/1000000" : "bytes 90-92/1000000",
                             "Content-Length": "3"], Data(repeating: first ? 5 : 90, count: 3))
        }
        let (app, id) = try await server.connect()
        let stream = try await app.stream(id: id, owner: "first")
        async let first = stream.read(5..<8)
        async let second = stream.read(90..<93)
        await fulfillment(of: [renewal, rejected], timeout: 2)
        received.finish()
        let result = try await [first, second]
        XCTAssertEqual(result, [Data([5, 5, 5]), Data([90, 90, 90])])
    }
}

extension BookStreamTests {
    func testRejectedRefreshOrSecondRejectionRequiresReconnectWithoutLooping() async throws {
        for status in [401, 200] {
            let server = RecordingServer()
            let renewal = expectation(description: "One renewal")
            renewal.assertForOverFulfill = true
            server.renew = {
                renewal.fulfill()
                return (status, Data(#"{"user":{"accessToken":"NEW","refreshToken":"ROTATED"}}"#.utf8))
            }
            let reads = expectation(description: "At most one replay")
            reads.expectedFulfillmentCount = status == 401 ? 1 : 2
            reads.assertForOverFulfill = true
            server.respond = { call in
                reads.fulfill()
                call.reply(401, [:], Data("PRIVATE".utf8))
            }
            let (app, id) = try await server.connect()
            let stream = try await app.stream(id: id, owner: "first")
            do {
                _ = try await stream.read(5..<8)
                XCTFail("Delivered unauthorized audio")
            } catch { XCTAssertEqual(error as? BookStreamError, .reconnect) }
            await fulfillment(of: [renewal, reads], timeout: 2)
            let shelf = await app.current()
            XCTAssertEqual(shelf.problem, .expired)
        }
    }
}

/// An immediate URLProtocol failure can discard a buffered byte before URLSession
/// delivers it. Inject loss at the session boundary after the prefix has arrived.
private final class InterruptedResponse: NSObject, URLSessionDataDelegate, @unchecked Sendable {
    private let receiver: URLSessionDataDelegate

    init(_ receiver: URLSessionDataDelegate) { self.receiver = receiver }

    func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive response: URLResponse,
                    completionHandler: @escaping @Sendable (URLSession.ResponseDisposition) -> Void) {
        receiver.urlSession?(session, dataTask: dataTask, didReceive: response, completionHandler: completionHandler)
    }

    func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
        receiver.urlSession?(session, dataTask: dataTask, didReceive: data)
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        let cut = (task.response as? HTTPURLResponse)?.value(forHTTPHeaderField: "X-Test-Disconnect") == "yes"
        receiver.urlSession?(session, task: task, didCompleteWithError: cut ? URLError(.networkConnectionLost) : error)
    }
}

extension BookStreamTests {
    func testLossBeforeAnyBytesRetriesTheOriginalOffset() async throws {
        let server = RecordingServer()
        let first = Atomic<Bool>(true)
        server.respond = { call in
            XCTAssertEqual(call.request.value(forHTTPHeaderField: "Range"), "bytes=5-7")
            if first.exchange(false, ordering: .relaxed) {
                call.client?.urlProtocol(call, didFailWithError: URLError(.networkConnectionLost))
            } else {
                call.reply(206, ["Content-Range": "bytes 5-7/1000000", "Content-Length": "3"], Data([5, 6, 7]))
            }
        }
        let (app, id) = try await server.connect()
        let stream = try await app.stream(id: id, owner: "first")
        let bytes = try await stream.read(5..<8)
        XCTAssertEqual(bytes, Data([5, 6, 7]))
    }

    func testInterruptedTransferContinuesAtFirstMissingByteOrReportsNetworkFailure() async throws {
        for interruptedAgain in [false, true] {
            let server = RecordingServer()
            let requests = expectation(description: "Original and one continuation")
            requests.expectedFulfillmentCount = 2
            requests.assertForOverFulfill = true
            let first = Atomic<Bool>(true)
            server.respond = { call in
                requests.fulfill()
                if first.exchange(false, ordering: .relaxed) {
                    XCTAssertEqual(call.request.value(forHTTPHeaderField: "Range"), "bytes=5-7")
                    call.reply(206, ["Content-Range": "bytes 5-7/1000000", "Content-Length": "3",
                                     "X-Test-Disconnect": "yes"], Data([5]))
                } else {
                    XCTAssertEqual(call.request.value(forHTTPHeaderField: "Range"), "bytes=6-7")
                    call.reply(206, ["Content-Range": "bytes 6-7/1000000", "Content-Length": "2",
                                     "X-Test-Disconnect": interruptedAgain ? "yes" : "no"],
                               interruptedAgain ? Data([6]) : Data([6, 7]))
                }
            }
            let (app, id) = try await server.connect(interruptAfterPrefix: true)
            let stream = try await app.stream(id: id, owner: "first")
            do {
                let bytes = try await stream.read(5..<8)
                XCTAssertFalse(interruptedAgain)
                XCTAssertEqual(bytes, Data([5, 6, 7]))
            } catch {
                XCTAssertTrue(interruptedAgain)
                XCTAssertEqual(error as? BookStreamError, .network)
            }
            await fulfillment(of: [requests], timeout: 1)
        }
    }
}

extension BookStreamTests {
    func testCancellingReadOrDisconnectStopsHTTPAndDiscardsPendingData() async throws {
        for disconnect in [false, true] {
            let server = RecordingServer()
            let started = expectation(description: "Range requested")
            let stopped = expectation(description: "HTTP cancelled")
            server.respond = { call in
                call.onStop = { stopped.fulfill() }
                started.fulfill()
            }
            let (app, id) = try await server.connect()
            let stream = try await app.stream(id: id, owner: "first")
            let pending = Task { try await stream.read(100..<200) }
            await fulfillment(of: [started], timeout: 2)
            if disconnect { try await app.disconnect() } else { pending.cancel() }
            await fulfillment(of: [stopped], timeout: 1)
            pending.cancel()
            do {
                _ = try await pending.value
                XCTFail("Delivered obsolete bytes")
            } catch { XCTAssertTrue(error is CancellationError) }
        }
    }
}

extension BookStreamTests {
    func testNativeBookSourceKeepsServerPrivateAndAlwaysUsesStandardPlayer() async throws {
        let server = RecordingServer()
        let (app, id) = try await server.connect()
        let source = PlaybackEngineSource(book: try await app.stream(id: id, owner: "first"))
        XCTAssertFalse(source.url.absoluteString.contains(server.host))
        XCTAssertFalse(source.url.absoluteString.contains("PRIVATE"))
        XCTAssertNil(source.url.query)
        XCTAssertFalse(source.isCopy)
        let decision = DualEngineRoutingPolicy.decide(effects: .init(smartSpeed: true), source: source,
                                                       availability: .supported, fallbackLockedForLoad: false)
        XCTAssertEqual(decision.engine, .standard)
    }
}

extension BookStreamTests {
    func testLateExpiredResponseCannotRestartFailedRenewal() async throws {
        let server = RecordingServer()
        let renewal = expectation(description: "One terminal renewal")
        renewal.assertForOverFulfill = true
        server.renew = {
            renewal.fulfill()
            return (401, Data())
        }
        let (late, release) = AsyncStream<RecordingProtocol>.makeStream()
        let pending = expectation(description: "Concurrent range in flight")
        server.respond = { call in
            if call.request.value(forHTTPHeaderField: "Range") == "bytes=10-19" {
                release.yield(call)
                pending.fulfill()
            } else {
                call.reply(401, [:], Data())
            }
        }
        let (app, id) = try await server.connect()
        let stream = try await app.stream(id: id, owner: "first")
        let second = Task { try await stream.read(10..<20) }
        await fulfillment(of: [pending], timeout: 2)
        do {
            _ = try await stream.read(0..<10)
            XCTFail("Unrenewed read succeeded")
        } catch { XCTAssertEqual(error as? BookStreamError, .reconnect) }
        release.finish()
        for await call in late { call.reply(401, [:], Data()) }
        do {
            _ = try await second.value
            XCTFail("Late read succeeded")
        } catch { XCTAssertEqual(error as? BookStreamError, .reconnect) }
        await fulfillment(of: [renewal], timeout: 2)
    }
}

extension BookStreamTests {
    func testSwitchInvalidatesTheOpenStreamAndRefusesAnotherListenersRecording() async throws {
        let server = RecordingServer()
        let (app, id) = try await server.connect()
        let old = try await app.stream(id: id, owner: "first")
        do {
            _ = try await app.stream(id: id, owner: "second")
            XCTFail("Opened another listener's stream")
        } catch { XCTAssertEqual(error as? BookStreamError, .reconnect) }
        await app.bindAccount("second")
        do {
            _ = try await old.read(0..<10)
            XCTFail("The old stream survived handover")
        } catch { XCTAssertTrue(error is CancellationError) }
    }
}

extension BookStreamTests {
    func testBackgroundBookSurvivesCacheEvictionAndReadsOfflineBeforeRenewing() async throws {
        let server = RecordingServer()
        server.length = 6
        server.chapters = #"[{"start":0,"title":"One"}]"#
        let root = server.folder.appending(path: "downloads")
        var requests: [(URLRequest, String)] = []
        let downloads = BookDownloads(root: root, session: { .shared }, submit: { _, request, description, _ in
            requests.append((request, description))
        })
        let (app, id) = try await server.connect(downloads: downloads)
        try await app.download(id: id)
        try await app.download(id: id)
        XCTAssertEqual(requests.count, 1)
        let (request, description) = try XCTUnwrap(requests.first)
        XCTAssertEqual(request.value(forHTTPHeaderField: "Authorization"), "Bearer PRIVATE")
        XCTAssertEqual(request.value(forHTTPHeaderField: "Accept-Encoding"), "identity")
        XCTAssertFalse(description.contains("PRIVATE"))
        XCTAssertNil(DownloadTransfer(description))
        let transfer = try XCTUnwrap(BookDownloads.transfer(description))
        let url = try XCTUnwrap(request.url)
        XCTAssertEqual(url.path, server.trackPath)
        XCTAssertNil(url.query)
        downloads.received(transfer, bytes: 3)
        let progress = try await app.downloadStates()
        XCTAssertEqual(progress.first?.bytes, 3)
        XCTAssertEqual(progress.first?.total, 6)
        XCTAssertEqual(progress.first?.attempt, transfer.task.attempt)
        let counts = try await app.downloadProgress()
        XCTAssertEqual(counts, [BookTransferProgress(attempt: transfer.task.attempt, bytes: 3)])
        let fields = try XCTUnwrap(JSONSerialization.jsonObject(with: JSONEncoder().encode(counts)) as? [[String: Any]])
        XCTAssertEqual(Set(fields[0].keys), ["attempt", "bytes"])
        let output = String(decoding: try JSONEncoder().encode(progress), as: UTF8.self)
        XCTAssertFalse(output.contains(server.host))
        XCTAssertFalse(output.contains("PRIVATE"))
        let file = server.folder.appending(path: "incoming")
        let data = Data([1, 2, 3, 4, 5, 6])
        try data.write(to: file)
        let reply = try XCTUnwrap(HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: nil))
        downloads.finished(transfer, file: file, response: reply)
        downloads.ended(transfer, error: nil)
        let stored = try await app.downloadStates()
        XCTAssertEqual(stored.first?.status, "downloaded")
        XCTAssertNil(stored.first?.attempt)
        let finished = try await app.downloadProgress()
        XCTAssertTrue(finished.isEmpty)
        let stream = try await app.stream(id: id, owner: "first")
        let end = try await stream.read(4..<6)
        XCTAssertEqual(end, Data([5, 6]))

        let reopened = BookDownloads(root: root, session: { .shared })
        let offline = Audiobookshelf(owner: "first", folder: { _ in server.folder.appending(path: "evicted") },
                                     read: { _ in server.saved }, write: { _, value in server.saved = value },
                                     transport: { BookTransport(send: { _ in
                                         XCTFail("Local playback should not call the server")
                                         throw URLError(.notConnectedToInternet)
                                     }, cancel: {}) }, downloads: reopened)
        let shelf = await offline.current()
        XCTAssertEqual(shelf.books.first?.id, id)
        let local = try await offline.stream(id: id, owner: "first")
        XCTAssertEqual(local.chapters.first?.title, "One")
        let middle = try await local.read(1..<4)
        XCTAssertEqual(middle, Data([2, 3, 4]))
        await offline.bindAccount("second")
        let other = try await offline.downloadStates()
        XCTAssertTrue(other.isEmpty)
        do {
            _ = try await local.read(0..<1)
            XCTFail("Old reader survived an account switch")
        } catch is CancellationError {}
        try await offline.clearAccount("first")
        XCTAssertFalse(FileManager.default.fileExists(atPath: root.appending(path: transfer.library.uuidString).path))
        try data.write(to: file)
        reopened.finished(transfer, file: file, response: reply)
        XCTAssertTrue(try reopened.recordings(transfer.library).isEmpty)
    }

    func testBookDownloadRejectsTruncationRedirectAndStaleCompletion() async throws {
        let server = RecordingServer()
        server.length = 3
        var attempts: [String] = []
        let downloads = BookDownloads(root: server.folder.appending(path: "downloads"), session: { .shared },
                                      submit: { _, _, description, _ in attempts.append(description) })
        let (app, id) = try await server.connect(downloads: downloads)
        let file = server.folder.appending(path: "incoming")
        let url = try XCTUnwrap(URL(string: "https://" + server.host + server.trackPath))
        let reply = try XCTUnwrap(HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: nil))
        try await app.download(id: id)
        let old = try XCTUnwrap(BookDownloads.transfer(attempts.last))
        try await app.removeDownload(id: id)
        try await app.download(id: id)
        try Data([1, 2, 3]).write(to: file)
        downloads.finished(old, file: file, response: reply)
        let pending = try await app.downloadStates()
        XCTAssertEqual(pending.first?.status, "downloading")
        let second = try XCTUnwrap(BookDownloads.transfer(attempts.last))
        try Data([1, 2]).write(to: file)
        downloads.finished(second, file: file, response: reply)
        let short = try await app.downloadStates()
        XCTAssertEqual(short.first?.status, "failed")
        try await app.download(id: id)
        let third = try XCTUnwrap(BookDownloads.transfer(attempts.last))
        try Data([1, 2, 3]).write(to: file)
        let other = try XCTUnwrap(HTTPURLResponse(url: url.appending(path: "elsewhere"), statusCode: 200,
                                                 httpVersion: nil, headerFields: nil))
        downloads.finished(third, file: file, response: other)
        let redirected = try await app.downloadStates()
        XCTAssertEqual(redirected.first?.status, "failed")
        try await app.disconnect()
        XCTAssertTrue(try downloads.recordings(third.library).isEmpty)
    }
}

extension BookStreamTests {
    func testInterruptedBookUsesResumeDataOnlyWithTheSameAuthorization() async throws {
        let server = RecordingServer()
        var attempts: [(URLRequest, String, Data?)] = []
        let downloads = BookDownloads(root: server.folder.appending(path: "downloads"), session: { .shared },
                                      submit: { _, request, name, data in attempts.append((request, name, data)) })
        let (app, id) = try await server.connect(downloads: downloads)
        try await app.download(id: id)
        let (request, name, _) = try XCTUnwrap(attempts.first)
        let transfer = try XCTUnwrap(BookDownloads.transfer(name))
        downloads.received(transfer, bytes: 700)
        let resume = Data("PRIVATE".utf8)
        let error = NSError(domain: NSURLErrorDomain, code: NSURLErrorNetworkConnectionLost,
                            userInfo: [NSURLSessionDownloadTaskResumeData: resume])
        downloads.ended(transfer, error: error, request: request)
        let progress = try await app.downloadStates()
        XCTAssertEqual(progress.first?.status, "interrupted")
        XCTAssertEqual(progress.first?.bytes, 700)
        try await app.download(id: id)
        XCTAssertEqual(attempts.last?.2, resume)
        var expired = request
        expired.setValue("Bearer OLD", forHTTPHeaderField: "Authorization")
        let next = try XCTUnwrap(BookDownloads.transfer(attempts.last?.1))
        downloads.ended(next, error: error, request: expired)
        try await app.download(id: id)
        XCTAssertNil(attempts.last?.2)
    }
}
