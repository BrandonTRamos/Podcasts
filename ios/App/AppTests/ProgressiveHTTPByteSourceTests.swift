import Foundation
import XCTest

/// Deterministic in-process controllable `HTTPByteTransport` for testing progressive chunked delivery,
/// HTTP `Range`, `If-Range` validators, non-Range hosts, redirects, stalls, errors, and cancellation.
final class ScriptedHTTPByteTransport: HTTPByteTransport, @unchecked Sendable {
    final class ScriptedTask: HTTPByteTask, @unchecked Sendable {
        let id: Int
        let request: HTTPByteRequest
        let callbacks: HTTPByteTaskCallbacks
        private let lock = NSLock()
        private var _isCancelled: Bool = false
        private var _isCompleted: Bool = false
        private var onCancelHandler: (() -> Void)?

        var isCancelled: Bool { lock.withLock { _isCancelled } }
        var isCompleted: Bool { lock.withLock { _isCompleted } }

        init(id: Int, request: HTTPByteRequest, callbacks: HTTPByteTaskCallbacks, onCancel: (() -> Void)? = nil) {
            self.id = id
            self.request = request
            self.callbacks = callbacks
            self.onCancelHandler = onCancel
        }

        func cancel() {
            let shouldNotify: Bool = lock.withLock {
                guard !_isCancelled && !_isCompleted else { return false }
                _isCancelled = true
                return true
            }
            if shouldNotify {
                onCancelHandler?()
                callbacks.onComplete(URLError(.cancelled))
            }
        }

        func sendResponse(_ response: HTTPByteResponse) {
            let active = lock.withLock { !_isCancelled && !_isCompleted }
            guard active else { return }
            callbacks.onResponse(response)
        }

        func sendData(_ data: Data) {
            let active = lock.withLock { !_isCancelled && !_isCompleted }
            guard active, !data.isEmpty else { return }
            callbacks.onData(data)
        }

        func finish(error: Error? = nil) {
            let shouldComplete = lock.withLock { () -> Bool in
                guard !_isCancelled && !_isCompleted else { return false }
                _isCompleted = true
                return true
            }
            if shouldComplete {
                callbacks.onComplete(error)
            }
        }

        /// Delivers raw callback even if canceled (used to verify generation tokens drop late stale bytes).
        func forceDeliverLateData(_ data: Data) {
            callbacks.onData(data)
        }
    }

    private let lock = NSLock()
    private let deliveryQueue = DispatchQueue(label: "com.tincan.tests.scripted-http", qos: .userInitiated)
    private var nextID: Int = 0
    private var _tasks: [ScriptedTask] = []
    private var _onStart: (@Sendable (ScriptedTask) -> Void)?

    var tasks: [ScriptedTask] { lock.withLock { _tasks } }
    var requests: [HTTPByteRequest] { lock.withLock { _tasks.map(\.request) } }

    var onStart: (@Sendable (ScriptedTask) -> Void)? {
        get { lock.withLock { _onStart } }
        set { lock.withLock { _onStart = newValue } }
    }

    func start(_ request: HTTPByteRequest, callbacks: HTTPByteTaskCallbacks) -> any HTTPByteTask {
        let (task, handler): (ScriptedTask, (@Sendable (ScriptedTask) -> Void)?) = lock.withLock {
            nextID += 1
            let t = ScriptedTask(id: nextID, request: request, callbacks: callbacks)
            _tasks.append(t)
            return (t, _onStart)
        }
        if let handler {
            deliveryQueue.async {
                handler(task)
            }
        }
        return task
    }

    func dispatch(_ block: @escaping @Sendable () -> Void) {
        deliveryQueue.async(execute: block)
    }
}

final class ProgressiveHTTPByteSourceTests: XCTestCase {
    private var tempCacheDir: URL!

    override func setUpWithError() throws {
        tempCacheDir = FileManager.default.temporaryDirectory
            .appending(path: "TinCanStreamCacheTests-\(UUID().uuidString)", directoryHint: .isDirectory)
        try FileManager.default.createDirectory(at: tempCacheDir, withIntermediateDirectories: true)
    }

    override func tearDownWithError() throws {
        if let tempCacheDir {
            try? FileManager.default.removeItem(at: tempCacheDir)
        }
    }

    // MARK: - ByteRangeSet & HTTP header parsing

    func testByteRangeSetMergesOverlappingAndAdjacentIntervals() {
        var set = ByteRangeSet()
        set.insert(0..<100)
        set.insert(200..<300)
        XCTAssertEqual(set.ranges, [0..<100, 200..<300])
        XCTAssertEqual(set.availableLength(from: 0), 100)
        XCTAssertEqual(set.availableLength(from: 50), 50)
        XCTAssertEqual(set.availableLength(from: 100), 0)
        XCTAssertEqual(set.firstGap(in: 0..<300), 100)

        set.insert(100..<200)
        XCTAssertEqual(set.ranges, [0..<300])
        XCTAssertTrue(set.contains(0..<300))
        XCTAssertNil(set.firstGap(in: 0..<300))
        XCTAssertEqual(set.totalCachedBytes, 300)

        set.insert(50..<350)
        XCTAssertEqual(set.ranges, [0..<350])
        XCTAssertEqual(set.totalCachedBytes, 350)
    }

    func testHTTPContentRangeAndValidatorParsing() {
        let range = HTTPContentRange.parse("bytes 100-199/1000")
        XCTAssertEqual(range, HTTPContentRange(start: 100, end: 199, totalLength: 1000))

        let openTotal = HTTPContentRange.parse("bytes 0-511/*")
        XCTAssertEqual(openTotal, HTTPContentRange(start: 0, end: 511, totalLength: nil))

        XCTAssertNil(HTTPContentRange.parse("bytes */1000"))
        XCTAssertNil(HTTPContentRange.parse("items 0-10/100"))
        XCTAssertNil(HTTPContentRange.parse("bytes 200-100/1000"))

        let url = URL(string: "https://cdn.example.com/ep.mp3")!
        let strongResponse = HTTPByteResponse(
            statusCode: 200,
            finalURL: url,
            contentLength: 5000,
            acceptsRanges: true,
            contentType: "audio/mpeg; charset=binary",
            eTag: "\"strong-etag\"",
            lastModified: "Wed, 21 Oct 2026 07:28:00 GMT"
        )
        XCTAssertEqual(strongResponse.contentType, "audio/mpeg")
        XCTAssertEqual(strongResponse.ifRangeValidator, "\"strong-etag\"")
        XCTAssertEqual(strongResponse.resolvedTotalLength, 5000)

        // Weak ETags MUST NOT be sent in If-Range; fall back to Last-Modified.
        let weakResponse = HTTPByteResponse(
            statusCode: 200,
            finalURL: url,
            eTag: "W/\"weak-etag\"",
            lastModified: "Wed, 21 Oct 2026 07:28:00 GMT"
        )
        XCTAssertEqual(weakResponse.ifRangeValidator, "Wed, 21 Oct 2026 07:28:00 GMT")
    }

    // MARK: - Cache protection & cleanup

    func testStreamCacheFilesExcludedFromBackupAndCleanedOnCloseAndLaunch() throws {
        let transport = ScriptedHTTPByteTransport()
        let url = URL(string: "https://cdn.example.com/episode.mp3")!
        let source = ProgressiveHTTPByteSource(url: url, transport: transport, cacheDirectory: tempCacheDir)
        source.start()

        let cacheFile = try XCTUnwrap(source.activeCacheFileURL)
        XCTAssertTrue(FileManager.default.fileExists(atPath: cacheFile.path))
        let resourceValues = try cacheFile.resourceValues(forKeys: [.isExcludedFromBackupKey])
        XCTAssertEqual(resourceValues.isExcludedFromBackup, true)

        source.close()
        XCTAssertFalse(FileManager.default.fileExists(atPath: cacheFile.path))

        // Simulate stale files left over from a crash -> `cleanAllOnLaunch` deletes them unconditionally.
        let stale1 = try StreamCacheStorage.createTempFile(in: tempCacheDir)
        let stale2 = try StreamCacheStorage.createTempFile(in: tempCacheDir)
        XCTAssertTrue(FileManager.default.fileExists(atPath: stale1.path))
        XCTAssertTrue(FileManager.default.fileExists(atPath: stale2.path))

        StreamCacheStorage.cleanAllOnLaunch(in: tempCacheDir)
        XCTAssertFalse(FileManager.default.fileExists(atPath: stale1.path))
        XCTAssertFalse(FileManager.default.fileExists(atPath: stale2.path))
    }

    // MARK: - Sequential caching, zero duplicate requests on rewind, and forward Range + If-Range

    func testRewindReadsDirectlyFromDiskWithZeroExtraHTTPRequests() throws {
        let payload = Data((0..<8192).map { UInt8($0 % 251) })
        let transport = ScriptedHTTPByteTransport()
        let url = URL(string: "https://cdn.example.com/ep.mp3")!
        let source = ProgressiveHTTPByteSource(url: url, transport: transport, cacheDirectory: tempCacheDir)
        defer { source.close() }

        source.start()
        XCTAssertEqual(transport.tasks.count, 1)
        let seqTask = transport.tasks[0]
        XCTAssertEqual(seqTask.request.acceptEncoding, "identity")
        XCTAssertNil(seqTask.request.byteRange)

        seqTask.sendResponse(HTTPByteResponse(
            statusCode: 200,
            finalURL: url,
            contentLength: Int64(payload.count),
            acceptsRanges: true,
            contentType: "audio/mpeg",
            eTag: "\"etag-1\""
        ))
        seqTask.sendData(payload.subdata(in: 0..<4096))

        // Read from offset 0, then seek backward / rewind within cached range -> 0 extra HTTP requests!
        if case .bytes(let first) = source.readCached(at: 0, maxLength: 1024) {
            XCTAssertEqual(first, payload.subdata(in: 0..<1024))
        } else {
            XCTFail("Expected cached bytes at 0")
        }

        XCTAssertEqual(source.prepareForRead(at: 512), .cached)
        XCTAssertEqual(transport.tasks.count, 1)

        if case .bytes(let rewound) = source.readCached(at: 512, maxLength: 1024) {
            XCTAssertEqual(rewound, payload.subdata(in: 512..<1536))
        } else {
            XCTFail("Expected cached bytes at 512")
        }
        XCTAssertEqual(transport.tasks.count, 1)
    }

    func testForwardSeekIssuesRangeWithIfRangeAndCancelsOldSequentialOn206() throws {
        let payload = Data((0..<16_384).map { UInt8(($0 * 7) % 251) })
        let transport = ScriptedHTTPByteTransport()
        let initialURL = URL(string: "https://feeds.example.com/ep.mp3")!
        let redirectedURL = URL(string: "https://cdn.example.com/final/ep.mp3")!
        let source = ProgressiveHTTPByteSource(url: initialURL, transport: transport, cacheDirectory: tempCacheDir)
        defer { source.close() }

        source.start()
        let seqTask = transport.tasks[0]
        seqTask.sendResponse(HTTPByteResponse(
            statusCode: 200,
            finalURL: redirectedURL,
            contentLength: Int64(payload.count),
            acceptsRanges: true,
            contentType: "audio/mpeg",
            eTag: "\"v42\""
        ))
        seqTask.sendData(payload.subdata(in: 0..<4096))

        // Seek forward past cached 4096 bytes to offset 12000 -> issues Range with If-Range to final redirected URL!
        XCTAssertEqual(source.prepareForRead(at: 12_000), .rangeRequested)
        XCTAssertEqual(transport.tasks.count, 2)
        let rangeTask = transport.tasks[1]
        XCTAssertEqual(rangeTask.request.url, redirectedURL)
        XCTAssertEqual(rangeTask.request.byteRange, HTTPByteRange(start: 12_000, end: nil))
        XCTAssertEqual(rangeTask.request.ifRange, "\"v42\"")
        XCTAssertEqual(rangeTask.request.acceptEncoding, "identity")
        // Sequential task stays alive until 206 is confirmed!
        XCTAssertFalse(seqTask.isCancelled)

        rangeTask.sendResponse(HTTPByteResponse(
            statusCode: 206,
            finalURL: redirectedURL,
            contentLength: Int64(payload.count - 12_000),
            contentRange: HTTPContentRange(start: 12_000, end: Int64(payload.count - 1), totalLength: Int64(payload.count)),
            acceptsRanges: true,
            contentType: "audio/mpeg",
            eTag: "\"v42\""
        ))
        // Once 206 is confirmed, sequential task is canceled so bandwidth isn't wasted.
        XCTAssertTrue(seqTask.isCancelled)

        rangeTask.sendData(payload.subdata(in: 12_000..<payload.count))
        rangeTask.finish()

        if case .bytes(let sought) = source.readCached(at: 12_000, maxLength: 4384) {
            XCTAssertEqual(sought, payload.subdata(in: 12_000..<payload.count))
        } else {
            XCTFail("Expected sought bytes")
        }
        // Earlier cached range 0..<4096 is STILL preserved on disk -> backward seek hits disk with 0 extra HTTP requests!
        XCTAssertEqual(source.prepareForRead(at: 100), .cached)
        XCTAssertEqual(transport.tasks.count, 2)
        if case .bytes(let earlier) = source.readCached(at: 100, maxLength: 500) {
            XCTAssertEqual(earlier, payload.subdata(in: 100..<600))
        } else {
            XCTFail("Expected earlier cached bytes")
        }
    }

    func testValidatorMismatchRejectsCorruptedBytesAndDegradesSafelyToSequential() throws {
        let original = Data(repeating: 0xAA, count: 16_384)
        let swappedDAI = Data(repeating: 0x55, count: 16_384)
        let transport = ScriptedHTTPByteTransport()
        let url = URL(string: "https://cdn.example.com/dai-ep.mp3")!
        let source = ProgressiveHTTPByteSource(url: url, transport: transport, cacheDirectory: tempCacheDir)
        defer { source.close() }

        source.start()
        let seqTask = transport.tasks[0]
        seqTask.sendResponse(HTTPByteResponse(
            statusCode: 200,
            finalURL: url,
            contentLength: Int64(original.count),
            acceptsRanges: true,
            contentType: "audio/mpeg",
            eTag: "\"v1\""
        ))
        seqTask.sendData(original.subdata(in: 0..<4096))

        XCTAssertEqual(source.prepareForRead(at: 8192), .rangeRequested)
        let rangeTask = transport.tasks[1]
        // Server returns 200 OK (If-Range mismatch — DAI swapped ads!).
        rangeTask.sendResponse(HTTPByteResponse(
            statusCode: 200,
            finalURL: url,
            contentLength: Int64(swappedDAI.count),
            acceptsRanges: true,
            contentType: "audio/mpeg",
            eTag: "\"v2\""
        ))
        XCTAssertTrue(rangeTask.isCancelled)
        // Late stale data from rejected range task must be dropped and never overwrite cache!
        rangeTask.forceDeliverLateData(swappedDAI.subdata(in: 0..<4096))
        XCTAssertFalse(seqTask.isCancelled)
        XCTAssertEqual(source.availableBytes(from: 8192), 0)

        // Sequential stream continues delivering the original consistent version!
        seqTask.sendData(original.subdata(in: 4096..<16_384))
        seqTask.finish()

        if case .bytes(let data) = source.readCached(at: 8192, maxLength: 1024) {
            XCTAssertEqual(data, Data(repeating: 0xAA, count: 1024))
        } else {
            XCTFail("Expected original uncorrupted bytes from sequential stream")
        }
    }

    func testValidatorMismatchAfterSequentialCanceledSignalsCleanFallback() {
        let original = Data(repeating: 0xAA, count: 20_000)
        let transport = ScriptedHTTPByteTransport()
        let url = URL(string: "https://cdn.example.com/dai-ep.mp3")!
        let source = ProgressiveHTTPByteSource(url: url, transport: transport, cacheDirectory: tempCacheDir)
        defer { source.close() }

        source.start()
        let seqTask = transport.tasks[0]
        seqTask.sendResponse(HTTPByteResponse(
            statusCode: 200,
            finalURL: url,
            contentLength: 20_000,
            acceptsRanges: true,
            contentType: "audio/mpeg",
            eTag: "\"v1\""
        ))
        seqTask.sendData(original.subdata(in: 0..<2048))

        // First Range seek succeeds with 206 -> cancels sequential task.
        XCTAssertEqual(source.prepareForRead(at: 16_000), .rangeRequested)
        let firstRange = transport.tasks[1]
        firstRange.sendResponse(HTTPByteResponse(
            statusCode: 206,
            finalURL: url,
            contentLength: 4000,
            contentRange: HTTPContentRange(start: 16_000, end: 19_999, totalLength: 20_000),
            acceptsRanges: true,
            eTag: "\"v1\""
        ))
        XCTAssertTrue(seqTask.isCancelled)

        // Second Range seek hits a validator mismatch (412) -> no sequential left -> clean fallback!
        XCTAssertEqual(source.prepareForRead(at: 8000), .rangeRequested)
        let secondRange = transport.tasks[2]
        secondRange.sendResponse(HTTPByteResponse(statusCode: 412, finalURL: url))
        XCTAssertEqual(source.fallbackReason, .unsupportedRangeSeek)
        if case .fallback(let reason) = source.readCached(at: 8000, maxLength: 512) {
            XCTAssertEqual(reason, .unsupportedRangeSeek)
        } else {
            XCTFail("Expected clean unsupportedRangeSeek fallback")
        }
    }

    func testNonRangeHostNeverIssuesRangeRequestAndWaitsForSequential() {
        let payload = Data((0..<8192).map { UInt8($0 % 251) })
        let transport = ScriptedHTTPByteTransport()
        let url = URL(string: "https://cdn.example.com/no-range.mp3")!
        let source = ProgressiveHTTPByteSource(url: url, transport: transport, cacheDirectory: tempCacheDir)
        defer { source.close() }

        source.start()
        let seqTask = transport.tasks[0]
        seqTask.sendResponse(HTTPByteResponse(
            statusCode: 200,
            finalURL: url,
            contentLength: Int64(payload.count),
            acceptsRanges: false,
            contentType: "audio/mpeg"
        ))
        seqTask.sendData(payload.subdata(in: 0..<2048))

        XCTAssertEqual(source.prepareForRead(at: 5000), .waitingForSequential)
        XCTAssertEqual(transport.tasks.count, 1)

        seqTask.sendData(payload.subdata(in: 2048..<8192))
        seqTask.finish()

        if case .bytes(let bytes) = source.readCached(at: 5000, maxLength: 1000) {
            XCTAssertEqual(bytes, payload.subdata(in: 5000..<6000))
        } else {
            XCTFail("Expected sequential bytes at 5000")
        }
    }

    // MARK: - HLS, non-audio MIME, HTTPS enforcement, and network errors

    func testHLSURLAndMIMETypesAndHTMLSignalImmediateFallback() {
        let transport = ScriptedHTTPByteTransport()

        // 1. `.m3u8` URL -> immediate fallback with 0 network tasks started.
        let hlsURLSource = ProgressiveHTTPByteSource(
            url: URL(string: "https://cdn.example.com/live/master.m3u8")!,
            transport: transport,
            cacheDirectory: tempCacheDir
        )
        defer { hlsURLSource.close() }
        hlsURLSource.start()
        XCTAssertEqual(hlsURLSource.fallbackReason, .hlsStream)
        XCTAssertEqual(transport.tasks.count, 0)

        // 2. HLS MIME type on extensionless URL -> cancels task immediately and flags `.hlsStream`.
        let hlsMimeSource = ProgressiveHTTPByteSource(
            url: URL(string: "https://cdn.example.com/stream/12345")!,
            transport: transport,
            cacheDirectory: tempCacheDir
        )
        defer { hlsMimeSource.close() }
        hlsMimeSource.start()
        let mimeTask = transport.tasks[0]
        mimeTask.sendResponse(HTTPByteResponse(
            statusCode: 200,
            finalURL: URL(string: "https://cdn.example.com/stream/12345")!,
            contentType: "application/vnd.apple.mpegurl"
        ))
        XCTAssertEqual(hlsMimeSource.fallbackReason, .hlsStream)
        XCTAssertTrue(mimeTask.isCancelled)

        // 3. `text/html` error page -> cancels task immediately and flags `.unsupportedFormat`.
        let htmlSource = ProgressiveHTTPByteSource(
            url: URL(string: "https://cdn.example.com/broken.mp3")!,
            transport: transport,
            cacheDirectory: tempCacheDir
        )
        defer { htmlSource.close() }
        htmlSource.start()
        let htmlTask = transport.tasks[1]
        htmlTask.sendResponse(HTTPByteResponse(
            statusCode: 200,
            finalURL: URL(string: "https://cdn.example.com/broken.mp3")!,
            contentType: "text/html; charset=utf-8"
        ))
        XCTAssertEqual(htmlSource.fallbackReason, .unsupportedFormat)
        XCTAssertTrue(htmlTask.isCancelled)
    }

    func testNonHTTPSURLRejectedImmediately() {
        let transport = ScriptedHTTPByteTransport()
        let source = ProgressiveHTTPByteSource(
            url: URL(string: "http://insecure.example.com/ep.mp3")!,
            transport: transport,
            cacheDirectory: tempCacheDir
        )
        defer { source.close() }
        source.start()

        XCTAssertEqual(transport.tasks.count, 0)
        if case .failure(let error) = source.readCached(at: 0, maxLength: 64) {
            let urlErr = error as? URLError
            XCTAssertEqual(urlErr?.code, .appTransportSecurityRequiresSecureConnection)
        } else {
            XCTFail("Expected ATS error for non-https URL")
        }
    }

    func testMidStreamNetworkErrorReportsSanitizedFailureAndPreservesCachedPrefix() {
        final class FailureBox: @unchecked Sendable {
            private let lock = NSLock()
            private var items: [Failure] = []
            func append(_ f: Failure) { lock.withLock { items.append(f) } }
            var values: [Failure] { lock.withLock { items } }
        }

        let payload = Data((0..<4096).map { UInt8($0 % 251) })
        let transport = ScriptedHTTPByteTransport()
        let url = URL(string: "https://cdn.example.com/ep.mp3")!
        let source = ProgressiveHTTPByteSource(url: url, transport: transport, cacheDirectory: tempCacheDir)
        defer { source.close() }

        let reportedFailures = FailureBox()
        source.onNetworkError = { reportedFailures.append($0) }

        source.start()
        let seqTask = transport.tasks[0]
        seqTask.sendResponse(HTTPByteResponse(
            statusCode: 200,
            finalURL: url,
            contentLength: 16_384,
            acceptsRanges: true,
            contentType: "audio/mpeg"
        ))
        seqTask.sendData(payload)
        seqTask.finish(error: URLError(.networkConnectionLost))

        let failures = reportedFailures.values
        XCTAssertEqual(failures.count, 1)
        XCTAssertTrue(failures[0].isNetwork)
        XCTAssertFalse(failures[0].summary.contains("cdn.example.com"))

        // Cached prefix still reads cleanly; reading past cached prefix surfaces the error.
        if case .bytes(let prefix) = source.readCached(at: 0, maxLength: 4096) {
            XCTAssertEqual(prefix, payload)
        } else {
            XCTFail("Expected cached prefix")
        }
        if case .failure(let error) = source.readCached(at: 4096, maxLength: 1024) {
            XCTAssertTrue(Failure(error).isNetwork)
        } else {
            XCTFail("Expected network failure past cached prefix")
        }
    }
}
