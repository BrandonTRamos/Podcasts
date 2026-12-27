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

    func testOutOfOrderRangeWritesBridgeMultipleIslandsWithoutLosingTheNextGap() {
        var set = ByteRangeSet()
        for range: Range<Int64> in [80..<90, 40..<50, 20..<30, 60..<70, 21..<24, 30..<65] {
            set.insert(range)
        }
        XCTAssertEqual(set.ranges, [20..<70, 80..<90])
        XCTAssertEqual(set.firstGap(in: 19..<90), 19)
        XCTAssertEqual(set.firstGap(in: 20..<90), 70)
        XCTAssertEqual(set.availableLength(from: 70), 0)
        XCTAssertTrue(set.contains(80..<90))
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

    func testPreparedRewindAfterTimeoutReadsThePrefixThenRestartsOnlyAtTheGap() throws {
        let transport = ScriptedHTTPByteTransport()
        let url = try XCTUnwrap(URL(string: "https://prepared.invalid/audio.mp3"))
        let source = ProgressiveHTTPByteSource(url: url, transport: transport, cacheDirectory: tempCacheDir)
        defer { source.close() }
        source.start()
        let initial = try XCTUnwrap(transport.tasks.first)
        initial.sendResponse(.init(statusCode: 200, finalURL: url, contentLength: 16, acceptsRanges: true))
        initial.sendData(Data([0, 1, 2, 3]))
        XCTAssertEqual(source.prepareForRead(at: 12), .rangeRequested)
        let seek = try XCTUnwrap(transport.tasks.last)
        seek.sendResponse(.init(statusCode: 206, finalURL: url, contentLength: 4,
                                contentRange: .init(start: 12, end: 15, totalLength: 16), acceptsRanges: true))
        seek.sendData(Data([12, 13]))
        seek.finish(error: URLError(.timedOut))
        source.cancelPendingRange()
        // Ordinary seeks and polling cannot trigger retries.
        XCTAssertEqual(source.prepareForRead(at: 0), .cached)
        XCTAssertEqual(source.prepareForRead(at: 4), .failure(URLError(.timedOut)))
        source.clearPreparedNetworkError()
        XCTAssertEqual(source.prepareForRead(at: 0), .cached)
        guard case .bytes(let prefix) = source.readCached(at: 0, maxLength: 16) else { return XCTFail("Lost prefix") }
        XCTAssertEqual(prefix, Data([0, 1, 2, 3]))
        XCTAssertEqual(transport.requests.count, 2)
        guard case .waiting = source.readCached(at: 4, maxLength: 8) else { return XCTFail("Timeout stayed sticky") }
        let resumed = try XCTUnwrap(transport.tasks.last)
        XCTAssertEqual(resumed.request.byteRange, HTTPByteRange(start: 4, end: nil))
        seek.callbacks.onComplete(URLError(.timedOut))
        guard case .waiting = source.readCached(at: 4, maxLength: 8) else { return XCTFail("Stale timeout took effect") }
        resumed.sendResponse(.init(statusCode: 206, finalURL: url, contentLength: 12,
                                   contentRange: .init(start: 4, end: 15, totalLength: 16), acceptsRanges: true))
        resumed.sendData(Data([4, 5]))
        resumed.finish(error: URLError(.timedOut))
        guard case .bytes(let bytes) = source.readCached(at: 4, maxLength: 8) else { return XCTFail("Missing resumed bytes") }
        XCTAssertEqual(bytes, Data([4, 5]))
        guard case .failure = source.readCached(at: 6, maxLength: 8) else { return XCTFail("Unbounded retry") }
        XCTAssertEqual(transport.requests.count, 3)
    }

    func testPreparedSeekNeverReopensClosedOrDeniedTransfers() throws {
        for code in [URLError.Code.userAuthenticationRequired, .badServerResponse, .timedOut] {
            let transport = ScriptedHTTPByteTransport()
            let url = try XCTUnwrap(URL(string: "https://prepared.invalid/audio.mp3"))
            let source = ProgressiveHTTPByteSource(url: url, transport: transport, cacheDirectory: tempCacheDir)
            defer { source.close() }
            source.start()
            let initial = try XCTUnwrap(transport.tasks.first)
            initial.sendResponse(.init(statusCode: 200, finalURL: url, contentLength: 16, acceptsRanges: true))
            initial.sendData(Data([0, 1]))
            initial.finish(error: URLError(code, userInfo: [NSUnderlyingErrorKey: URLError(.timedOut)]))
            if code == .timedOut { source.cancelAll() }
            source.clearPreparedNetworkError()
            source.prefetchPreparedGap(from: 0)
            XCTAssertEqual(source.prepareForRead(at: 2), .failure(URLError(code == .timedOut ? .cancelled : code)))
            XCTAssertEqual(transport.requests.count, 1)
        }
    }

    func testPreparedPrefetchAvoidsExistingTransfersIslandsAndStaleCallbacks() throws {
        let transport = ScriptedHTTPByteTransport()
        let url = try XCTUnwrap(URL(string: "https://prepared.invalid/audio.mp3"))
        let source = ProgressiveHTTPByteSource(url: url, transport: transport, cacheDirectory: tempCacheDir)
        defer { source.close() }
        source.start()
        let initial = try XCTUnwrap(transport.tasks.first)
        initial.sendResponse(.init(statusCode: 200, finalURL: url, contentLength: 16, acceptsRanges: true))
        initial.sendData(Data([0, 1]))
        source.prefetchPreparedGap(from: 1)
        XCTAssertEqual(transport.requests.count, 1)
        XCTAssertEqual(source.prepareForRead(at: 8), .rangeRequested)
        let stale = try XCTUnwrap(transport.tasks.last)
        stale.sendResponse(.init(statusCode: 206, finalURL: url, contentLength: 8,
                                 contentRange: .init(start: 8, end: 15, totalLength: 16), acceptsRanges: true))
        stale.sendData(Data([8, 9]))
        XCTAssertEqual(source.prepareForRead(at: 0), .cached)
        XCTAssertTrue(stale.isCancelled)
        source.prefetchPreparedGap(from: 1)
        guard transport.requests.count == 3 else { return XCTFail("Expected one early gap request") }
        let prefetch = transport.tasks[2]
        XCTAssertEqual(prefetch.request.byteRange, .init(start: 2, end: 7))
        source.prefetchPreparedGap(from: 1)
        stale.callbacks.onData(Data([0xff]))
        stale.callbacks.onComplete(URLError(.timedOut))
        guard case .waiting = source.readCached(at: 2, maxLength: 10) else { return XCTFail("Lost active gap") }
        XCTAssertEqual(transport.requests.count, 3)
        prefetch.sendResponse(.init(statusCode: 206, finalURL: url, contentLength: 6,
                                    contentRange: .init(start: 2, end: 7, totalLength: 16), acceptsRanges: true))
        prefetch.sendData(Data([2, 3, 4, 5, 6, 7]))
        prefetch.finish()
        guard case .bytes(let bytes) = source.readCached(at: 0, maxLength: 16) else { return XCTFail("Missing audio") }
        XCTAssertEqual(bytes, Data(0..<10))
        XCTAssertNil(source.terminalError)
    }

    func testTransientPrefetchFailureLeavesOneDemandReadAtTheGap() throws {
        let transport = ScriptedHTTPByteTransport()
        let url = try XCTUnwrap(URL(string: "https://prepared.invalid/audio.mp3"))
        let source = ProgressiveHTTPByteSource(url: url, transport: transport, cacheDirectory: tempCacheDir)
        defer { source.close() }
        source.start()
        let initial = try XCTUnwrap(transport.tasks.first)
        initial.sendResponse(.init(statusCode: 200, finalURL: url, contentLength: 92_894_474, acceptsRanges: true))
        initial.sendData(Data(repeating: 1, count: 1_480_144))
        initial.finish(error: URLError(.timedOut))
        source.prefetchPreparedGap(from: 16_384)
        XCTAssertEqual(transport.tasks.count, 1)
        source.clearPreparedNetworkError()
        source.prefetchPreparedGap(from: 16_384)
        XCTAssertEqual(transport.requests.last?.byteRange, .init(start: 1_480_144, end: nil))
        transport.tasks.last?.finish(error: URLError(.timedOut))
        source.prefetchPreparedGap(from: 16_384)
        XCTAssertEqual(transport.tasks.count, 2)
        XCTAssertNil(source.terminalError)
        guard case .waiting = source.readCached(at: 1_480_144, maxLength: 16_384) else {
            return XCTFail("A transient prefetch failure prevented the demand read")
        }
        XCTAssertEqual(transport.requests.last?.byteRange, .init(start: 1_480_144, end: nil))
        transport.tasks.last?.finish(error: URLError(.timedOut))
        guard case .failure = source.readCached(at: 1_480_144, maxLength: 16_384) else {
            return XCTFail("A demand failure must reach playback")
        }
        XCTAssertEqual(transport.tasks.count, 3)
    }

    func testAnotherDeliberateResumeCanRestartATimedOutPrefetch() throws {
        let transport = ScriptedHTTPByteTransport()
        let url = try XCTUnwrap(URL(string: "https://prepared.invalid/audio.mp3"))
        let source = ProgressiveHTTPByteSource(url: url, transport: transport, cacheDirectory: tempCacheDir)
        defer { source.close() }
        source.start()
        let initial = try XCTUnwrap(transport.tasks.first)
        initial.sendResponse(.init(statusCode: 200, finalURL: url, contentLength: 16, acceptsRanges: true))
        initial.sendData(Data([0, 1]))
        initial.finish(error: URLError(.timedOut))
        XCTAssertTrue(source.clearPreparedNetworkError())
        source.prefetchPreparedGap(from: 0)
        transport.tasks.last?.finish(error: URLError(.timedOut))
        XCTAssertNil(source.terminalError)
        source.prefetchPreparedGap(from: 0)
        XCTAssertEqual(transport.requests.count, 2)
        XCTAssertTrue(source.clearPreparedNetworkError())
        XCTAssertFalse(source.clearPreparedNetworkError())
        source.prefetchPreparedGap(from: 0)
        XCTAssertEqual(transport.requests.count, 3)
        XCTAssertEqual(transport.requests.last?.byteRange, .init(start: 2, end: nil))
    }

    func testPreparedPrefetchDenialOrInvalidResponseStopsFurtherReads() throws {
        for code in [URLError.Code.userAuthenticationRequired, .badServerResponse] {
            let transport = ScriptedHTTPByteTransport()
            let url = try XCTUnwrap(URL(string: "https://prepared.invalid/audio.mp3"))
            let source = ProgressiveHTTPByteSource(url: url, transport: transport, cacheDirectory: tempCacheDir)
            defer { source.close() }
            source.start()
            let initial = try XCTUnwrap(transport.tasks.first)
            initial.sendResponse(.init(statusCode: 200, finalURL: url, contentLength: 16, acceptsRanges: true))
            initial.sendData(Data([0, 1]))
            initial.finish(error: URLError(.timedOut))
            source.clearPreparedNetworkError()
            source.prefetchPreparedGap(from: 0)
            transport.tasks.last?.finish(error: URLError(code, userInfo: [NSUnderlyingErrorKey: URLError(.timedOut)]))
            source.clearPreparedNetworkError()
            source.prefetchPreparedGap(from: 0)
            guard case .failure(let failure) = source.readCached(at: 2, maxLength: 8) else {
                return XCTFail("Invalid response triggered another request")
            }
            XCTAssertEqual((failure as? URLError)?.code, code)
            XCTAssertEqual(transport.tasks.count, 2)
        }
    }

    // MARK: - Regression tests: gap fetch after forward+backward seek, isAtEndOfStream, readBlocking fast-fail

    func testBackwardSeekIntoCachedPrefixAfterForwardRangeSeekFetchesMiddleGapToTrueEOF() throws {
        let payload = Data((0..<16_384).map { UInt8(($0 * 13 + 5) % 251) })
        let transport = ScriptedHTTPByteTransport()
        let url = URL(string: "https://cdn.example.com/gap-test.mp3")!
        let source = ProgressiveHTTPByteSource(url: url, transport: transport, cacheDirectory: tempCacheDir)
        defer { source.close() }

        source.start()
        let seqTask = try XCTUnwrap(transport.tasks.first)
        seqTask.sendResponse(HTTPByteResponse(
            statusCode: 200,
            finalURL: url,
            contentLength: Int64(payload.count),
            acceptsRanges: true,
            contentType: "audio/mpeg",
            eTag: "\"gap-v1\""
        ))
        seqTask.sendData(payload.subdata(in: 0..<4096))

        // 1. Forward Range seek to 12,000 -> 206 cancels sequential, leaving 4096..<12000 uncached!
        XCTAssertEqual(source.prepareForRead(at: 12_000), .rangeRequested)
        XCTAssertEqual(transport.tasks.count, 2)
        let firstRange = try XCTUnwrap(transport.tasks.dropFirst().first)
        firstRange.sendResponse(HTTPByteResponse(
            statusCode: 206,
            finalURL: url,
            contentLength: Int64(payload.count - 12_000),
            contentRange: HTTPContentRange(start: 12_000, end: Int64(payload.count - 1), totalLength: Int64(payload.count)),
            acceptsRanges: true,
            contentType: "audio/mpeg",
            eTag: "\"gap-v1\""
        ))
        XCTAssertTrue(seqTask.isCancelled)
        firstRange.sendData(payload.subdata(in: 12_000..<payload.count))
        firstRange.finish()

        // Open-ended Range reached true EOF even though `isAtSequentialEOF` is false.
        XCTAssertFalse(source.isAtSequentialEOF)
        XCTAssertTrue(source.isAtEndOfStream(offset: Int64(payload.count)))
        XCTAssertFalse(source.isAtEndOfStream(offset: 4096))

        // 2. Seek backward into cached prefix (offset 1000) -> zero extra HTTP requests at seek time.
        XCTAssertEqual(source.prepareForRead(at: 1000), .cached)
        XCTAssertEqual(transport.tasks.count, 2)

        // Read through the end of the cached prefix.
        if case .bytes(let prefix) = source.readCached(at: 1000, maxLength: 4096) {
            XCTAssertEqual(prefix, payload.subdata(in: 1000..<4096))
        } else {
            XCTFail("Expected cached prefix bytes 1000..<4096")
        }

        // 3. Reading at 4096 hits the uncached middle gap -> MUST launch an open-ended Range request
        //    and return `.waiting` (NEVER premature `.eof`)!
        if case .waiting = source.readCached(at: 4096, maxLength: 4096) {
            // Expected
        } else {
            XCTFail("Expected .waiting when crossing uncached middle gap at 4096")
        }
        XCTAssertEqual(transport.tasks.count, 3)
        let gapRange = try XCTUnwrap(transport.tasks.dropFirst(2).first, "Missing request for the uncached gap")
        XCTAssertEqual(gapRange.request.byteRange, HTTPByteRange(start: 4096, end: nil))
        XCTAssertEqual(gapRange.request.ifRange, "\"gap-v1\"")

        // Calling readCached again while gap fetch is in flight must not spawn duplicate Range tasks.
        if case .waiting = source.readCached(at: 4096, maxLength: 4096) {
            // Expected
        } else {
            XCTFail("Expected .waiting while gap Range request is active")
        }
        XCTAssertEqual(transport.tasks.count, 3)

        // Deliver the gap bytes -> read continuously across the gap and into the tail to true EOF!
        gapRange.sendResponse(HTTPByteResponse(
            statusCode: 206,
            finalURL: url,
            contentLength: Int64(payload.count - 4096),
            contentRange: HTTPContentRange(start: 4096, end: Int64(payload.count - 1), totalLength: Int64(payload.count)),
            acceptsRanges: true,
            contentType: "audio/mpeg",
            eTag: "\"gap-v1\""
        ))
        gapRange.sendData(payload.subdata(in: 4096..<12_000))

        var collected = Data()
        var cursor: Int64 = 4096
        while cursor < Int64(payload.count) {
            switch source.readCached(at: cursor, maxLength: 2048) {
            case .bytes(let chunk):
                collected.append(chunk)
                cursor += Int64(chunk.count)
            default:
                XCTFail("Expected contiguous bytes at offset \(cursor)")
                return
            }
        }
        XCTAssertEqual(collected, payload.subdata(in: 4096..<payload.count))

        if case .eof = source.readCached(at: Int64(payload.count), maxLength: 1024) {
            // Expected true EOF
        } else {
            XCTFail("Expected .eof at true end of payload")
        }
    }

    func testReadBlockingFailsFastOnRangeErrorWhileSequentialRemainsActive() {
        let url = URL(string: "https://cdn.example.com/moov-eof.m4a")!

        // Case A: Network error on tail Range request while sequential is still open.
        do {
            let transport = ScriptedHTTPByteTransport()
            let source = ProgressiveHTTPByteSource(url: url, transport: transport, cacheDirectory: tempCacheDir)
            defer { source.close() }

            transport.onStart = { task in
                if task.request.byteRange != nil {
                    task.finish(error: URLError(.networkConnectionLost))
                }
            }

            source.start()
            let seqTask = transport.tasks[0]
            seqTask.sendResponse(HTTPByteResponse(
                statusCode: 200,
                finalURL: url,
                contentLength: 65_536,
                acceptsRanges: true,
                contentType: "audio/mp4"
            ))
            seqTask.sendData(Data(repeating: 0x11, count: 4096))

            let start = Date()
            let result = source.readBlocking(at: 50_000, count: 1024, timeout: 10.0)
            let elapsed = Date().timeIntervalSince(start)

            XCTAssertLessThan(elapsed, 1.5, "readBlocking must fail fast instead of tight-looping until timeout")
            let rangeRequests = transport.requests.filter { $0.byteRange != nil }
            XCTAssertEqual(rangeRequests.count, 1, "Must not tight-loop retrying failing Range requests")
            if case .failure(let error) = result {
                XCTAssertEqual((error as? URLError)?.code, .networkConnectionLost)
            } else {
                XCTFail("Expected .failure(networkConnectionLost)")
            }
        }

        // Case B: HTTP 500 error on tail Range request while sequential is still open.
        do {
            let transport = ScriptedHTTPByteTransport()
            let source = ProgressiveHTTPByteSource(url: url, transport: transport, cacheDirectory: tempCacheDir)
            defer { source.close() }

            transport.onStart = { task in
                if task.request.byteRange != nil {
                    task.sendResponse(HTTPByteResponse(statusCode: 500, finalURL: url))
                }
            }

            source.start()
            let seqTask = transport.tasks[0]
            seqTask.sendResponse(HTTPByteResponse(
                statusCode: 200,
                finalURL: url,
                contentLength: 65_536,
                acceptsRanges: true,
                contentType: "audio/mp4"
            ))
            seqTask.sendData(Data(repeating: 0x22, count: 4096))

            let start = Date()
            let result = source.readBlocking(at: 50_000, count: 1024, timeout: 10.0)
            let elapsed = Date().timeIntervalSince(start)

            XCTAssertLessThan(elapsed, 1.5, "readBlocking must fail fast on HTTP 500 Range response")
            let rangeRequests = transport.requests.filter { $0.byteRange != nil }
            XCTAssertEqual(rangeRequests.count, 1)
            if case .failure(let error) = result {
                XCTAssertEqual((error as? URLError)?.code, .badServerResponse)
            } else {
                XCTFail("Expected .failure(badServerResponse)")
            }
        }
    }
}
