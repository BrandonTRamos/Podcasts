import Foundation

/// Sorted, merged set of non-overlapping cached byte intervals (`[lowerBound, upperBound)`).
struct ByteRangeSet: Equatable, Sendable {
    private(set) var ranges: [Range<Int64>] = []

    var isEmpty: Bool { ranges.isEmpty }

    var totalCachedBytes: Int64 {
        ranges.reduce(0) { $0 + ($1.upperBound - $1.lowerBound) }
    }

    mutating func insert(_ newRange: Range<Int64>) {
        guard newRange.lowerBound < newRange.upperBound else { return }
        var lower = newRange.lowerBound
        var upper = newRange.upperBound
        var merged: [Range<Int64>] = []
        merged.reserveCapacity(ranges.count + 1)

        var inserted = false
        for existing in ranges {
            if existing.upperBound < lower {
                merged.append(existing)
            } else if upper < existing.lowerBound {
                if !inserted {
                    merged.append(lower..<upper)
                    inserted = true
                }
                merged.append(existing)
            } else {
                lower = min(lower, existing.lowerBound)
                upper = max(upper, existing.upperBound)
            }
        }
        if !inserted {
            merged.append(lower..<upper)
        }
        ranges = merged
    }

    func contains(_ range: Range<Int64>) -> Bool {
        guard range.lowerBound < range.upperBound else { return true }
        for existing in ranges {
            if existing.lowerBound <= range.lowerBound && existing.upperBound >= range.upperBound {
                return true
            }
            if existing.lowerBound > range.lowerBound {
                return false
            }
        }
        return false
    }

    /// Number of contiguous cached bytes available starting at `offset` (`0` if `offset` is not cached).
    func availableLength(from offset: Int64) -> Int64 {
        guard offset >= 0 else { return 0 }
        for existing in ranges {
            if offset >= existing.lowerBound && offset < existing.upperBound {
                return existing.upperBound - offset
            }
            if existing.lowerBound > offset {
                return 0
            }
        }
        return 0
    }

    /// Returns the first uncached byte offset within `range`, or `nil` if `range` is completely cached.
    func firstGap(in range: Range<Int64>) -> Int64? {
        guard range.lowerBound < range.upperBound else { return nil }
        var cursor = range.lowerBound
        for existing in ranges {
            if existing.upperBound <= cursor { continue }
            if existing.lowerBound > cursor {
                return cursor
            }
            cursor = existing.upperBound
            if cursor >= range.upperBound {
                return nil
            }
        }
        return cursor < range.upperBound ? cursor : nil
    }
}

/// Manages temporary on-disk stream cache files in `Caches/SmartSpeedStreams/`.
///
/// Files are excluded from iCloud backup on both macOS and iOS, protected with
/// `.completeUntilFirstUserAuthentication` on iOS for locked playback, bounded to active streams,
/// and deleted without ever touching Apple Required Reason file-timestamp APIs.
enum StreamCacheStorage {
    static var defaultDirectory: URL {
        let base = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask).first
            ?? FileManager.default.temporaryDirectory
        return base.appending(path: "SmartSpeedStreams", directoryHint: .isDirectory)
    }

    @discardableResult
    static func ensureDirectory(at directory: URL = defaultDirectory) throws -> URL {
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        protect(directory)
        return directory
    }

    static func createTempFile(in directory: URL = defaultDirectory) throws -> URL {
        let dir = try ensureDirectory(at: directory)
        let fileURL = dir.appending(path: "stream-\(UUID().uuidString).cache")
        #if os(iOS)
        let attributes: [FileAttributeKey: Any] = [
            .protectionKey: FileProtectionType.completeUntilFirstUserAuthentication
        ]
        #else
        let attributes: [FileAttributeKey: Any]? = nil
        #endif
        guard FileManager.default.createFile(atPath: fileURL.path, contents: nil, attributes: attributes) else {
            throw NSError(domain: NSCocoaErrorDomain, code: NSFileWriteUnknownError)
        }
        protect(fileURL)
        return fileURL
    }

    static func removeFile(at url: URL) {
        try? FileManager.default.removeItem(at: url)
    }

    /// Deletes all leftover temporary stream cache files from prior runs on app launch.
    /// Uses directory enumeration with `includingPropertiesForKeys: nil` (zero file-timestamp APIs).
    static func cleanAllOnLaunch(in directory: URL = defaultDirectory) {
        cleanExcept([], in: directory)
    }

    /// Deletes every file in `directory` except those explicitly retained in `keep`.
    static func cleanExcept(_ keep: Set<URL>, in directory: URL = defaultDirectory) {
        let keepPaths = Set(keep.map { $0.standardizedFileURL.path })
        guard let entries = try? FileManager.default.contentsOfDirectory(
            at: directory,
            includingPropertiesForKeys: nil
        ) else {
            return
        }
        for entry in entries {
            if !keepPaths.contains(entry.standardizedFileURL.path) {
                try? FileManager.default.removeItem(at: entry)
            }
        }
    }

    private static func protect(_ url: URL) {
        #if os(iOS)
        try? FileManager.default.setAttributes(
            [.protectionKey: FileProtectionType.completeUntilFirstUserAuthentication],
            ofItemAtPath: url.path
        )
        #endif
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        var mutableURL = url
        try? mutableURL.setResourceValues(values)
    }
}

extension PlaybackEngineSupport {
    private static let hlsMIMETypes: Set<String> = [
        "application/vnd.apple.mpegurl",
        "application/x-mpegurl",
        "audio/mpegurl",
        "audio/x-mpegurl",
        "application/mpegurl"
    ]

    private static let unsupportedMIMETypes: Set<String> = [
        "text/html",
        "text/plain",
        "text/xml",
        "text/css",
        "text/javascript",
        "application/xhtml+xml",
        "application/json",
        "application/xml",
        "application/javascript",
        "video/mp2t"
    ]

    static func isHLSMIMEType(_ contentType: String?) -> Bool {
        guard let mime = contentType?.lowercased() else { return false }
        return hlsMIMETypes.contains(mime)
    }

    static func isUnsupportedStreamMIMEType(_ contentType: String?) -> Bool {
        guard let mime = contentType?.lowercased() else { return false }
        if unsupportedMIMETypes.contains(mime) { return true }
        if mime.hasPrefix("text/") || mime.hasPrefix("image/") || mime.hasPrefix("font/") {
            return true
        }
        return false
    }
}

/// Progressive HTTP byte cache streaming an episode over a single sequential request into a bounded
/// temporary file in `Caches`, supporting zero-request disk reads on pause/rewind/backward seeks,
/// HTTP `Range` + `If-Range` forward seeks and M4A trailer reads, safe degradation on non-Range hosts
/// or validator mismatches, and generation-guarded immediate cancellation.
///
/// Compiles on both macOS (`AppTests`) and iOS (`App`) with zero `UIKit`, `Capacitor`, or `AVAudioSession` imports.
final class ProgressiveHTTPByteSource: @unchecked Sendable {
    enum ReadResult {
        case bytes(Data)
        case waiting
        case eof
        case fallback(PlaybackEngineFallbackReason)
        case failure(Error)
    }

    enum RangePrepareResult: Equatable {
        case cached
        case rangeRequested
        case waitingForSequential
        case eof
        case fallback(PlaybackEngineFallbackReason)
        case failure(Error)

        static func == (lhs: RangePrepareResult, rhs: RangePrepareResult) -> Bool {
            switch (lhs, rhs) {
            case (.cached, .cached),
                 (.rangeRequested, .rangeRequested),
                 (.waitingForSequential, .waitingForSequential),
                 (.eof, .eof):
                return true
            case (.fallback(let a), .fallback(let b)):
                return a == b
            case (.failure(let a), .failure(let b)):
                let nsA = a as NSError
                let nsB = b as NSError
                return nsA.domain == nsB.domain && nsA.code == nsB.code
            default:
                return false
            }
        }
    }

    enum BlockingReadResult {
        case bytes(Data)
        case eof
        case cancelled
        case fallback(PlaybackEngineFallbackReason)
        case failure(Error)
    }

    /// Prefetch window used by `readBlocking` (non-optimized M4A) so header/trailer atom walks coalesce
    /// into a single tail HTTP `Range` request instead of many tiny reads.
    static let blockingPrefetchBytes: Int64 = 64 * 1024
    static let tailSnapToEOFThresholdBytes: Int64 = 256 * 1024

    let initialURL: URL
    let cacheDirectory: URL

    private let transport: any HTTPByteTransport
    private let condition = NSCondition()

    private var generation: UInt64 = 0
    private var rangeGeneration: UInt64 = 0
    private var isStarted: Bool = false
    private var isClosed: Bool = false
    private var rangeCancelCounter: UInt64 = 0

    private var cacheFileURL: URL?
    private var fileHandle: FileHandle?
    private var cachedRanges = ByteRangeSet()

    private var sequentialTask: (any HTTPByteTask)?
    private var isSequentialActive: Bool = false
    private var isSequentialEOF: Bool = false
    private var sequentialCursor: Int64 = 0
    private var hasReceivedInitialResponse: Bool = false

    private var rangeTask: (any HTTPByteTask)?
    private var isRangeActive: Bool = false
    private var isRangeAccepted: Bool = false
    private var rangeExpectedStart: Int64 = 0
    private var rangeRequestedEnd: Int64?
    private var rangeCursor: Int64 = 0
    private var rangeCancelSequentialOnAccept: Bool = false
    private var openEndedRangeHitEOF: Bool = false

    private var _finalURL: URL
    private var _totalLength: Int64?
    private var _acceptsRanges: Bool = false
    private var _validator: String?
    private var _contentType: String?
    private var _fallbackReason: PlaybackEngineFallbackReason?
    private var _terminalError: Error?
    private var _rangeError: Error?

    private var _onBytesAvailable: (@Sendable () -> Void)?
    private var _onNetworkError: (@Sendable (Failure) -> Void)?

    var onBytesAvailable: (@Sendable () -> Void)? {
        get { withLock { _onBytesAvailable } }
        set { withLock { _onBytesAvailable = newValue } }
    }

    var onNetworkError: (@Sendable (Failure) -> Void)? {
        get { withLock { _onNetworkError } }
        set { withLock { _onNetworkError = newValue } }
    }

    var finalURL: URL { withLock { _finalURL } }
    var totalLength: Int64? { withLock { _totalLength } }
    var canRangeSeek: Bool { withLock { _acceptsRanges } }
    var validator: String? { withLock { _validator } }
    var contentType: String? { withLock { _contentType } }
    var fallbackReason: PlaybackEngineFallbackReason? { withLock { _fallbackReason } }
    var terminalError: Error? { withLock { _terminalError } }
    var isAtSequentialEOF: Bool { withLock { isSequentialEOF } }
    var activeCacheFileURL: URL? { withLock { cacheFileURL } }
    var totalCachedBytes: Int64 { withLock { cachedRanges.totalCachedBytes } }

    /// True when `offset` is at or past the verified end of the stream (whether reached via the
    /// sequential download, an open-ended Range request, or a known `Content-Length` / `Content-Range` total).
    func isAtEndOfStream(offset: Int64) -> Bool {
        withLock { isAtEndOfStreamLocked(offset: offset) }
    }

    init(
        url: URL,
        transport: any HTTPByteTransport = URLSessionHTTPByteTransport.shared,
        cacheDirectory: URL = StreamCacheStorage.defaultDirectory
    ) {
        self.initialURL = url
        self._finalURL = url
        self.transport = transport
        self.cacheDirectory = cacheDirectory
    }

    deinit {
        close()
    }

    /// Starts the single sequential HTTP request writing into a fresh temporary cache file.
    func start() {
        var notifyBytes = false
        var requestToStart: (HTTPByteRequest, UInt64)?

        condition.lock()
        guard !isStarted, !isClosed else {
            condition.unlock()
            return
        }
        isStarted = true
        generation &+= 1
        let gen = generation

        if PlaybackEngineSupport.isHLSURL(initialURL) {
            _fallbackReason = .hlsStream
            notifyBytes = true
            condition.broadcast()
            condition.unlock()
            if notifyBytes { fireBytesAvailable() }
            return
        }

        guard initialURL.scheme?.lowercased() == "https" else {
            _terminalError = URLError(.appTransportSecurityRequiresSecureConnection)
            notifyBytes = true
            condition.broadcast()
            condition.unlock()
            if notifyBytes { fireBytesAvailable() }
            return
        }

        do {
            let tempURL = try StreamCacheStorage.createTempFile(in: cacheDirectory)
            let handle = try FileHandle(forUpdating: tempURL)
            cacheFileURL = tempURL
            fileHandle = handle
            isSequentialActive = true
            sequentialCursor = 0
            requestToStart = (HTTPByteRequest(url: initialURL, acceptEncoding: "identity"), gen)
        } catch {
            _terminalError = error
            notifyBytes = true
            condition.broadcast()
        }
        condition.unlock()

        if let (request, gen) = requestToStart {
            let task = transport.start(
                request,
                callbacks: HTTPByteTaskCallbacks(
                    onResponse: { [weak self] response in
                        self?.handleSequentialResponse(response, generation: gen)
                    },
                    onData: { [weak self] data in
                        self?.handleSequentialData(data, generation: gen)
                    },
                    onComplete: { [weak self] error in
                        self?.handleSequentialComplete(error, generation: gen)
                    }
                )
            )
            var shouldCancelImmediately = false
            condition.lock()
            if generation == gen && !isClosed && isSequentialActive {
                sequentialTask = task
            } else {
                shouldCancelImmediately = true
            }
            condition.unlock()
            if shouldCancelImmediately {
                task.cancel()
            }
        } else if notifyBytes {
            fireBytesAvailable()
        }
    }

    func availableBytes(from offset: Int64) -> Int64 {
        withLock { cachedRanges.availableLength(from: offset) }
    }

    /// Non-blocking read from the local disk cache at `offset`.
    /// If an uncached middle gap is reached while no HTTP task covers `offset` (e.g. after a forward Range seek
    /// canceled the sequential stream followed by a backward seek into the cached prefix), launches an open-ended
    /// `Range` request at `offset` (carrying `If-Range`) and returns `.waiting` instead of premature `.eof`.
    func readCached(at offset: Int64, maxLength: Int) -> ReadResult {
        guard offset >= 0, maxLength > 0 else { return .eof }
        var taskToCancel: (any HTTPByteTask)?

        condition.lock()
        if isClosed {
            condition.unlock()
            return .failure(URLError(.cancelled))
        }
        if let reason = _fallbackReason {
            condition.unlock()
            return .fallback(reason)
        }
        if isAtEndOfStreamLocked(offset: offset) {
            condition.unlock()
            return .eof
        }

        let avail = cachedRanges.availableLength(from: offset)
        if avail > 0 {
            let count = Int(min(Int64(maxLength), avail))
            do {
                let data = try readDiskLocked(at: offset, count: count)
                condition.unlock()
                return data.isEmpty ? .eof : .bytes(data)
            } catch {
                _terminalError = error
                condition.unlock()
                return .failure(error)
            }
        }

        // Offset is not currently cached. Determine if we're failed, waiting on an active task, or hitting a gap.
        if let error = _terminalError {
            condition.unlock()
            return .failure(error)
        }
        if isRangeActive {
            let endBound = rangeRequestedEnd ?? Int64.max
            if offset >= rangeCursor && offset <= endBound {
                condition.unlock()
                return .waiting
            }
        }
        if isSequentialActive && sequentialCursor <= offset {
            condition.unlock()
            return .waiting
        }
        guard isStarted else {
            condition.unlock()
            return .eof
        }

        // Uncached gap with no active task covering `offset` and NOT at true EOF:
        // launch an open-ended Range request from `offset` (carrying `If-Range`) if the host supports ranges.
        if _acceptsRanges {
            rangeGeneration &+= 1
            let gen = generation
            let rGen = rangeGeneration
            taskToCancel = rangeTask
            rangeTask = nil
            _rangeError = nil
            isRangeActive = true
            isRangeAccepted = false
            rangeExpectedStart = offset
            rangeRequestedEnd = nil
            rangeCursor = offset
            rangeCancelSequentialOnAccept = true
            openEndedRangeHitEOF = false

            let req = HTTPByteRequest(
                url: _finalURL,
                byteRange: HTTPByteRange(start: offset, end: nil),
                ifRange: _validator,
                acceptEncoding: "identity"
            )
            condition.unlock()

            taskToCancel?.cancel()
            launchRangeTask(req, generation: gen, rangeGeneration: rGen)
            return .waiting
        }

        _fallbackReason = .unsupportedRangeSeek
        condition.unlock()
        return .fallback(.unsupportedRangeSeek)
    }

    /// Prepares the byte cache for reading from `offset` (used on seeks).
    ///
    /// - If `offset` is already cached on disk: returns `.cached` with ZERO HTTP requests.
    /// - If `offset` is uncached and the host advertised `Accept-Ranges: bytes`: issues a single open-ended
    ///   `Range` request carrying `If-Range` (when a validator is available), keeping the sequential task
    ///   alive until `206` is confirmed so validator mismatches degrade cleanly without corrupting frames.
    /// - On non-Range hosts: waits for sequential arrival if sequential is still progressing.
    func prepareForRead(at offset: Int64) -> RangePrepareResult {
        let clampedOffset = max(offset, 0)
        var taskToCancel: (any HTTPByteTask)?
        var rangeRequestToStart: (HTTPByteRequest, UInt64, UInt64)?
        var result: RangePrepareResult = .cached

        condition.lock()
        if isClosed {
            condition.unlock()
            return .failure(URLError(.cancelled))
        }
        if let reason = _fallbackReason {
            condition.unlock()
            return .fallback(reason)
        }
        if isAtEndOfStreamLocked(offset: clampedOffset) {
            condition.unlock()
            return .eof
        }
        if cachedRanges.availableLength(from: clampedOffset) > 0 {
            // Already cached on disk -> cancel any stale range request, issue ZERO new HTTP requests.
            if isRangeActive {
                rangeGeneration &+= 1
                taskToCancel = rangeTask
                rangeTask = nil
                isRangeActive = false
                isRangeAccepted = false
            }
            openEndedRangeHitEOF = false
            condition.unlock()
            taskToCancel?.cancel()
            return .cached
        }
        if let error = _terminalError {
            condition.unlock()
            return .failure(error)
        }

        // Uncached offset: issue HTTP Range if host supports ranges; otherwise wait for sequential arrival.
        if _acceptsRanges {
            rangeGeneration &+= 1
            let gen = generation
            let rGen = rangeGeneration
            taskToCancel = rangeTask
            rangeTask = nil
            _rangeError = nil
            isRangeActive = true
            isRangeAccepted = false
            rangeExpectedStart = clampedOffset
            rangeRequestedEnd = nil
            rangeCursor = clampedOffset
            rangeCancelSequentialOnAccept = true
            openEndedRangeHitEOF = false

            let req = HTTPByteRequest(
                url: _finalURL,
                byteRange: HTTPByteRange(start: clampedOffset, end: nil),
                ifRange: _validator,
                acceptEncoding: "identity"
            )
            rangeRequestToStart = (req, gen, rGen)
            result = .rangeRequested
        } else if isSequentialActive && sequentialCursor <= clampedOffset {
            result = .waitingForSequential
        } else if isSequentialEOF {
            result = .eof
        } else {
            _fallbackReason = .unsupportedRangeSeek
            result = .fallback(.unsupportedRangeSeek)
        }
        condition.unlock()

        taskToCancel?.cancel()
        if let (req, gen, rGen) = rangeRequestToStart {
            launchRangeTask(req, generation: gen, rangeGeneration: rGen)
        }
        return result
    }

    /// Blocking cached/range read used by `AudioFileOpenWithCallbacks` for non-optimized M4A files.
    /// Never runs on the main actor; wakes immediately on data arrival, error, cancellation, or timeout.
    func readBlocking(at offset: Int64, count: Int, timeout: TimeInterval = 15.0) -> BlockingReadResult {
        guard offset >= 0, count > 0 else { return .eof }
        let deadline = Date().addingTimeInterval(max(timeout, 0.05))

        condition.lock()
        let initialCancelCount = rangeCancelCounter
        var observedRangeGen: UInt64?

        while true {
            if isClosed || rangeCancelCounter != initialCancelCount {
                condition.unlock()
                return .cancelled
            }
            if let reason = _fallbackReason {
                condition.unlock()
                return .fallback(reason)
            }

            let targetCount: Int64
            if let total = _totalLength {
                if offset >= total {
                    condition.unlock()
                    return .eof
                }
                targetCount = min(Int64(count), total - offset)
            } else {
                targetCount = Int64(count)
            }

            let avail = cachedRanges.availableLength(from: offset)
            if avail >= targetCount || (avail > 0 && isSequentialEOF && _totalLength == nil) {
                let bytesToRead = Int(min(targetCount, avail))
                do {
                    let data = try readDiskLocked(at: offset, count: bytesToRead)
                    condition.unlock()
                    return data.isEmpty ? .eof : .bytes(data)
                } catch {
                    _terminalError = error
                    condition.unlock()
                    return .failure(error)
                }
            }

            if let error = _terminalError {
                condition.unlock()
                return .failure(error)
            }
            if observedRangeGen != nil, let rangeError = _rangeError {
                _rangeError = nil
                condition.unlock()
                return .failure(rangeError)
            }

            let neededOffset = offset + avail
            let isCoveredByActiveRange: Bool
            if isRangeActive {
                let endBound = rangeRequestedEnd ?? Int64.max
                isCoveredByActiveRange = neededOffset >= rangeCursor && neededOffset <= endBound
            } else {
                isCoveredByActiveRange = false
            }

            if isCoveredByActiveRange {
                observedRangeGen = rangeGeneration
            } else {
                if _acceptsRanges {
                    let prefetchLen = max(targetCount - avail, Self.blockingPrefetchBytes)
                    let fetchEnd: Int64?
                    if let total = _totalLength {
                        if total - neededOffset <= Self.tailSnapToEOFThresholdBytes {
                            fetchEnd = total - 1
                        } else {
                            fetchEnd = min(neededOffset + prefetchLen - 1, total - 1)
                        }
                    } else {
                        fetchEnd = neededOffset + prefetchLen - 1
                    }

                    rangeGeneration &+= 1
                    let gen = generation
                    let rGen = rangeGeneration
                    let previousRangeTask = rangeTask
                    rangeTask = nil
                    _rangeError = nil
                    isRangeActive = true
                    isRangeAccepted = false
                    rangeExpectedStart = neededOffset
                    rangeRequestedEnd = fetchEnd
                    rangeCursor = neededOffset
                    rangeCancelSequentialOnAccept = false
                    openEndedRangeHitEOF = false
                    observedRangeGen = rGen

                    let req = HTTPByteRequest(
                        url: _finalURL,
                        byteRange: HTTPByteRange(start: neededOffset, end: fetchEnd),
                        ifRange: _validator,
                        acceptEncoding: "identity"
                    )
                    condition.unlock()
                    previousRangeTask?.cancel()
                    launchRangeTask(req, generation: gen, rangeGeneration: rGen)
                    condition.lock()
                    continue
                } else if !isSequentialActive {
                    let reason: PlaybackEngineFallbackReason = .nonOptimizedContainer
                    _fallbackReason = reason
                    condition.unlock()
                    return .fallback(reason)
                }
            }

            if Date() >= deadline {
                condition.unlock()
                return .failure(URLError(.timedOut))
            }
            _ = condition.wait(until: deadline)
        }
    }

    /// Thread-safely cancels any in-flight range request and wakes blocked `readBlocking` calls
    /// without destroying the cache file or sequential stream (used when a rapid seek supersedes an older seek).
    func cancelPendingRange() {
        var taskToCancel: (any HTTPByteTask)?
        condition.lock()
        rangeCancelCounter &+= 1
        rangeGeneration &+= 1
        taskToCancel = rangeTask
        rangeTask = nil
        _rangeError = nil
        isRangeActive = false
        isRangeAccepted = false
        condition.broadcast()
        condition.unlock()
        taskToCancel?.cancel()
    }

    /// Thread-safely cancels all in-flight HTTP tasks and wakes any blocked reads immediately.
    func cancelAll() {
        var tasks: [any HTTPByteTask] = []
        condition.lock()
        isClosed = true
        generation &+= 1
        rangeGeneration &+= 1
        rangeCancelCounter &+= 1
        if let seq = sequentialTask {
            tasks.append(seq)
            sequentialTask = nil
        }
        if let rng = rangeTask {
            tasks.append(rng)
            rangeTask = nil
        }
        isSequentialActive = false
        isRangeActive = false
        isRangeAccepted = false
        _rangeError = nil
        condition.broadcast()
        condition.unlock()

        for task in tasks {
            task.cancel()
        }
    }

    /// Cancels all in-flight requests, closes the local cache file handle, and deletes the temporary cache file.
    func close() {
        var tasks: [any HTTPByteTask] = []
        var handleToClose: FileHandle?
        var fileToDelete: URL?

        condition.lock()
        isClosed = true
        generation &+= 1
        rangeGeneration &+= 1
        rangeCancelCounter &+= 1
        if let seq = sequentialTask {
            tasks.append(seq)
            sequentialTask = nil
        }
        if let rng = rangeTask {
            tasks.append(rng)
            rangeTask = nil
        }
        isSequentialActive = false
        isRangeActive = false
        isRangeAccepted = false
        _rangeError = nil
        handleToClose = fileHandle
        fileHandle = nil
        fileToDelete = cacheFileURL
        cacheFileURL = nil
        _onBytesAvailable = nil
        _onNetworkError = nil
        condition.broadcast()
        condition.unlock()

        for task in tasks {
            task.cancel()
        }
        try? handleToClose?.close()
        if let fileToDelete {
            StreamCacheStorage.removeFile(at: fileToDelete)
        }
    }

    // MARK: - Sequential stream callbacks

    private func handleSequentialResponse(_ response: HTTPByteResponse, generation gen: UInt64) {
        var taskToCancel: (any HTTPByteTask)?
        var notifyBytes = false

        condition.lock()
        guard gen == generation, !isClosed, isSequentialActive else {
            condition.unlock()
            return
        }

        hasReceivedInitialResponse = true
        _finalURL = response.finalURL
        _contentType = response.contentType

        if PlaybackEngineSupport.isHLSURL(response.finalURL) || PlaybackEngineSupport.isHLSMIMEType(response.contentType) {
            _fallbackReason = .hlsStream
            isSequentialActive = false
            taskToCancel = sequentialTask
            sequentialTask = nil
            notifyBytes = true
            condition.broadcast()
            condition.unlock()
            taskToCancel?.cancel()
            if notifyBytes { fireBytesAvailable() }
            return
        }

        if PlaybackEngineSupport.isUnsupportedStreamMIMEType(response.contentType) {
            _fallbackReason = .unsupportedFormat
            isSequentialActive = false
            taskToCancel = sequentialTask
            sequentialTask = nil
            notifyBytes = true
            condition.broadcast()
            condition.unlock()
            taskToCancel?.cancel()
            if notifyBytes { fireBytesAvailable() }
            return
        }

        guard (200...299).contains(response.statusCode) else {
            let code: URLError.Code = response.statusCode == 404 ? .fileDoesNotExist : .badServerResponse
            _terminalError = URLError(code)
            isSequentialActive = false
            taskToCancel = sequentialTask
            sequentialTask = nil
            notifyBytes = true
            condition.broadcast()
            condition.unlock()
            taskToCancel?.cancel()
            if notifyBytes { fireBytesAvailable() }
            return
        }

        _totalLength = response.resolvedTotalLength
        _acceptsRanges = response.acceptsRanges
        _validator = response.ifRangeValidator
        notifyBytes = true
        condition.broadcast()
        condition.unlock()

        if notifyBytes { fireBytesAvailable() }
    }

    private func handleSequentialData(_ data: Data, generation gen: UInt64) {
        guard !data.isEmpty else { return }
        var notifyBytes = false
        var taskToCancel: (any HTTPByteTask)?

        condition.lock()
        guard gen == generation, !isClosed, isSequentialActive else {
            condition.unlock()
            return
        }
        do {
            let writeOffset = sequentialCursor
            try writeDiskLocked(data, at: writeOffset)
            let endOffset = writeOffset + Int64(data.count)
            cachedRanges.insert(writeOffset..<endOffset)
            sequentialCursor = endOffset
            notifyBytes = true
        } catch {
            _terminalError = error
            isSequentialActive = false
            taskToCancel = sequentialTask
            sequentialTask = nil
            notifyBytes = true
        }
        condition.broadcast()
        condition.unlock()

        taskToCancel?.cancel()
        if notifyBytes { fireBytesAvailable() }
    }

    private func handleSequentialComplete(_ error: Error?, generation gen: UInt64) {
        var notifyBytes = false
        var networkFailure: Failure?

        condition.lock()
        guard gen == generation, !isClosed else {
            condition.unlock()
            return
        }
        // Ignore completion if sequential was already intentionally stopped (e.g. superseded by 206 range seek).
        guard isSequentialActive else {
            condition.unlock()
            return
        }
        isSequentialActive = false
        sequentialTask = nil

        if let error {
            let urlErr = error as? URLError
            if urlErr?.code != .cancelled {
                _terminalError = error
                let failure = Failure(error)
                if failure.isNetwork {
                    networkFailure = failure
                }
            }
        } else {
            isSequentialEOF = true
            if _totalLength == nil {
                _totalLength = sequentialCursor
            }
        }
        notifyBytes = true
        condition.broadcast()
        condition.unlock()

        if let networkFailure {
            fireNetworkError(networkFailure)
        }
        if notifyBytes {
            fireBytesAvailable()
        }
    }

    // MARK: - Range request callbacks

    private func launchRangeTask(_ request: HTTPByteRequest, generation gen: UInt64, rangeGeneration rGen: UInt64) {
        let task = transport.start(
            request,
            callbacks: HTTPByteTaskCallbacks(
                onResponse: { [weak self] response in
                    self?.handleRangeResponse(response, generation: gen, rangeGeneration: rGen)
                },
                onData: { [weak self] data in
                    self?.handleRangeData(data, generation: gen, rangeGeneration: rGen)
                },
                onComplete: { [weak self] error in
                    self?.handleRangeComplete(error, generation: gen, rangeGeneration: rGen)
                }
            )
        )
        var shouldCancelImmediately = false
        condition.lock()
        if generation == gen && rangeGeneration == rGen && !isClosed && isRangeActive {
            rangeTask = task
        } else {
            shouldCancelImmediately = true
        }
        condition.unlock()
        if shouldCancelImmediately {
            task.cancel()
        }
    }

    private func handleRangeResponse(_ response: HTTPByteResponse, generation gen: UInt64, rangeGeneration rGen: UInt64) {
        var tasksToCancel: [any HTTPByteTask] = []
        var notifyBytes = false

        condition.lock()
        guard gen == generation, rGen == rangeGeneration, !isClosed, isRangeActive else {
            condition.unlock()
            return
        }

        // Validate 206 Partial Content with matching start offset, consistent total length, and consistent validator.
        let validatorMatches: Bool
        if let expectedValidator = _validator, let returnedValidator = response.ifRangeValidator {
            validatorMatches = (returnedValidator == expectedValidator)
        } else {
            validatorMatches = true
        }

        if response.statusCode == 206,
           validatorMatches,
           let contentRange = response.contentRange,
           contentRange.start == rangeExpectedStart,
           (_totalLength == nil || contentRange.totalLength == nil || contentRange.totalLength == _totalLength) {
            isRangeAccepted = true
            _rangeError = nil
            rangeCursor = contentRange.start
            if _totalLength == nil, let total = contentRange.totalLength {
                _totalLength = total
            }
            if rangeCancelSequentialOnAccept, isSequentialActive {
                isSequentialActive = false
                if let seq = sequentialTask {
                    tasksToCancel.append(seq)
                    sequentialTask = nil
                }
            }
            condition.broadcast()
            condition.unlock()
            for t in tasksToCancel { t.cancel() }
            return
        }

        // Range request was NOT satisfied safely as 206 (e.g. 200 validator mismatch/ignored Range, 412, 416,
        // mismatched ETag, or HTTP error). Cancel immediately and NEVER write mismatched bytes into the cache!
        let rejectedStart = rangeExpectedStart
        let wasBoundedTrailerFetch = !rangeCancelSequentialOnAccept
        rangeGeneration &+= 1
        if let rng = rangeTask {
            tasksToCancel.append(rng)
            rangeTask = nil
        }
        isRangeActive = false
        isRangeAccepted = false

        if response.statusCode == 416, let total = _totalLength, rejectedStart >= total {
            openEndedRangeHitEOF = true
            notifyBytes = true
        } else if response.statusCode == 200 || response.statusCode == 206 || response.statusCode == 412 || response.statusCode == 416 {
            // Host ignored Range or If-Range validator mismatched. Degrade safely without corrupting frames:
            // - For a bounded M4A trailer fetch, fall back immediately instead of waiting for full-file download.
            // - For a forward seek, wait for sequential arrival if the original sequential stream is still
            //   progressing toward `rejectedStart`; otherwise surface clean fallback to standard engine.
            _acceptsRanges = false
            if wasBoundedTrailerFetch {
                _fallbackReason = .nonOptimizedContainer
            } else if !(isSequentialActive && sequentialCursor <= rejectedStart) {
                _fallbackReason = .unsupportedRangeSeek
            }
            notifyBytes = true
        } else {
            let code: URLError.Code = response.statusCode == 404 ? .fileDoesNotExist : .badServerResponse
            let httpError = URLError(code)
            _rangeError = httpError
            if !(isSequentialActive && sequentialCursor <= rejectedStart) {
                _terminalError = httpError
            }
            notifyBytes = true
        }

        condition.broadcast()
        condition.unlock()

        for t in tasksToCancel { t.cancel() }
        if notifyBytes { fireBytesAvailable() }
    }

    private func handleRangeData(_ data: Data, generation gen: UInt64, rangeGeneration rGen: UInt64) {
        guard !data.isEmpty else { return }
        var taskToCancel: (any HTTPByteTask)?
        var notifyBytes = false

        condition.lock()
        guard gen == generation, rGen == rangeGeneration, !isClosed, isRangeActive, isRangeAccepted else {
            condition.unlock()
            return
        }
        do {
            let writeOffset = rangeCursor
            try writeDiskLocked(data, at: writeOffset)
            let endOffset = writeOffset + Int64(data.count)
            cachedRanges.insert(writeOffset..<endOffset)
            rangeCursor = endOffset
            notifyBytes = true
        } catch {
            _terminalError = error
            isRangeActive = false
            isRangeAccepted = false
            taskToCancel = rangeTask
            rangeTask = nil
            notifyBytes = true
        }
        condition.broadcast()
        condition.unlock()

        taskToCancel?.cancel()
        if notifyBytes { fireBytesAvailable() }
    }

    private func handleRangeComplete(_ error: Error?, generation gen: UInt64, rangeGeneration rGen: UInt64) {
        var notifyBytes = false
        var networkFailure: Failure?

        condition.lock()
        guard gen == generation, rGen == rangeGeneration, !isClosed, isRangeActive else {
            condition.unlock()
            return
        }
        let wasOpenEnded = rangeRequestedEnd == nil
        let wasAccepted = isRangeAccepted
        isRangeActive = false
        isRangeAccepted = false
        rangeTask = nil

        if let error {
            let urlErr = error as? URLError
            if urlErr?.code != .cancelled {
                _rangeError = error
                if !isSequentialActive {
                    _terminalError = error
                }
                let failure = Failure(error)
                if failure.isNetwork {
                    networkFailure = failure
                }
            }
        } else if !wasAccepted {
            _rangeError = URLError(.badServerResponse)
        } else if wasOpenEnded {
            openEndedRangeHitEOF = true
            if _totalLength == nil {
                _totalLength = rangeCursor
            }
        } else if rangeCursor <= rangeExpectedStart {
            _rangeError = URLError(.badServerResponse)
        }
        notifyBytes = true
        condition.broadcast()
        condition.unlock()

        if let networkFailure {
            fireNetworkError(networkFailure)
        }
        if notifyBytes {
            fireBytesAvailable()
        }
    }

    // MARK: - Disk I/O (must hold `condition`)

    private func writeDiskLocked(_ data: Data, at offset: Int64) throws {
        guard let handle = fileHandle else {
            throw URLError(.cancelled)
        }
        try handle.seek(toOffset: UInt64(offset))
        try handle.write(contentsOf: data)
    }

    private func readDiskLocked(at offset: Int64, count: Int) throws -> Data {
        guard let handle = fileHandle else {
            throw URLError(.cancelled)
        }
        try handle.seek(toOffset: UInt64(offset))
        return try handle.read(upToCount: count) ?? Data()
    }

    // MARK: - Lock & callback helpers

    private func isAtEndOfStreamLocked(offset: Int64) -> Bool {
        if let total = _totalLength, offset >= total {
            return true
        }
        if isSequentialEOF && offset >= sequentialCursor {
            return true
        }
        if openEndedRangeHitEOF && offset >= rangeCursor {
            return true
        }
        return false
    }

    private func withLock<T>(_ body: () -> T) -> T {
        condition.lock()
        defer { condition.unlock() }
        return body()
    }

    private func fireBytesAvailable() {
        let handler = withLock { _onBytesAvailable }
        handler?()
    }

    private func fireNetworkError(_ failure: Failure) {
        let handler = withLock { _onNetworkError }
        handler?(failure)
    }
}
