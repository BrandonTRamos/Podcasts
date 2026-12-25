import Foundation

/// Sorted, merged set of non-overlapping cached byte intervals (`[lowerBound, upperBound)`).
struct ByteRangeSet: Equatable, Sendable {
    private(set) var ranges: [Range<Int64>] = []

    var isEmpty: Bool { ranges.isEmpty }

    var totalCachedBytes: Int64 {
        ranges.reduce(0) { $0 + ($1.upperBound - $1.lowerBound) }
    }

    /// The first interval that could touch or contain this offset, or the insertion point at the end.
    private func firstEnding(atOrAfter offset: Int64) -> Int {
        var low = 0
        var high = ranges.count
        while low < high {
            let mid = (low + high) / 2
            if ranges[mid].upperBound < offset { low = mid + 1 }
            else { high = mid }
        }
        return low
    }

    mutating func insert(_ range: Range<Int64>) {
        guard !range.isEmpty else { return }
        let first = firstEnding(atOrAfter: range.lowerBound)
        var end = first
        var lower = range.lowerBound
        var upper = range.upperBound
        while end < ranges.count && ranges[end].lowerBound <= upper {
            lower = min(lower, ranges[end].lowerBound)
            upper = max(upper, ranges[end].upperBound)
            end += 1
        }
        // Sequential network chunks normally just extend one interval in place.
        if end == first + 1 { ranges[first] = lower..<upper }
        else { ranges.replaceSubrange(first..<end, with: CollectionOfOne(lower..<upper)) }
    }

    private func cachedEnd(from offset: Int64) -> Int64 {
        let i = firstEnding(atOrAfter: offset)
        return i < ranges.count && ranges[i].lowerBound <= offset ? ranges[i].upperBound : offset
    }

    func contains(_ range: Range<Int64>) -> Bool { firstGap(in: range) == nil }

    func availableLength(from offset: Int64) -> Int64 {
        offset < 0 ? 0 : cachedEnd(from: offset) - offset
    }

    /// Adjacent intervals are already merged, so the first gap follows the covering interval.
    func firstGap(in range: Range<Int64>) -> Int64? {
        let end = cachedEnd(from: range.lowerBound)
        return end < range.upperBound ? end : nil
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
        "text/html", "text/plain", "text/xml", "text/css", "text/javascript",
        "application/xhtml+xml", "application/json", "application/xml", "application/javascript", "video/mp2t"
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

    private var rangeTask: (any HTTPByteTask)?
    private var isRangeActive: Bool = false
    private var isRangeAccepted: Bool = false
    private var rangeExpectedStart: Int64 = 0
    private var rangeRequestedEnd: Int64?
    private var rangeCursor: Int64 = 0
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
    struct Startup {
        let prefix: Int64
        let eof: Bool
        let fallback: PlaybackEngineFallbackReason?
        let error: Error?
    }
    // Data and completion can both arrive between two polls. Observe them under one lock.
    var startup: Startup {
        withLock { Startup(prefix: cachedRanges.availableLength(from: 0), eof: isSequentialEOF,
                           fallback: _fallbackReason, error: _terminalError) }
    }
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
        condition.lock()
        guard !isStarted, !isClosed else {
            condition.unlock()
            return
        }
        isStarted = true
        generation &+= 1
        if PlaybackEngineSupport.isHLSURL(initialURL) {
            _fallbackReason = .hlsStream
        } else if initialURL.scheme?.lowercased() != "https" {
            _terminalError = URLError(.appTransportSecurityRequiresSecureConnection)
        } else {
            do {
                let url = try StreamCacheStorage.createTempFile(in: cacheDirectory)
                fileHandle = try FileHandle(forUpdating: url)
                cacheFileURL = url
                isSequentialActive = true
                let id = Transfer(generation: generation, range: nil)
                condition.unlock()
                launch(HTTPByteRequest(url: initialURL, acceptEncoding: "identity"), id: id)
                return
            } catch {
                _terminalError = error
            }
        }
        condition.broadcast()
        condition.unlock()
        onBytesAvailable?()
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
        var afterUnlock: (() -> Void)?
        condition.lock()
        defer {
            condition.unlock()
            afterUnlock?()
        }
        if isClosed { return .failure(URLError(.cancelled)) }
        if let reason = _fallbackReason { return .fallback(reason) }
        if isAtEndOfStreamLocked(offset: offset) { return .eof }

        let available = cachedRanges.availableLength(from: offset)
        if available > 0 {
            do {
                let data = try readDiskLocked(at: offset, count: Int(min(Int64(maxLength), available)))
                return data.isEmpty ? .eof : .bytes(data)
            } catch {
                _terminalError = error
                return .failure(error)
            }
        }

        if let error = _terminalError { return .failure(error) }
        if rangeCovers(offset) || sequentialCovers(offset) { return .waiting }
        guard isStarted else { return .eof }
        guard _acceptsRanges else {
            _fallbackReason = .unsupportedRangeSeek
            return .fallback(.unsupportedRangeSeek)
        }
        afterUnlock = prepareRangeLocked(from: offset)
        return .waiting
    }

    /// A cached seek cancels stale ranges. A missing byte starts one open-ended If-Range
    /// request where supported. Keep sequential delivery until a matching 206 arrives.
    func prepareForRead(at offset: Int64) -> RangePrepareResult {
        let offset = max(offset, 0)
        var afterUnlock: (() -> Void)?
        condition.lock()
        defer {
            condition.unlock()
            afterUnlock?()
        }
        if isClosed { return .failure(URLError(.cancelled)) }
        if let reason = _fallbackReason { return .fallback(reason) }
        if isAtEndOfStreamLocked(offset: offset) { return .eof }
        if cachedRanges.availableLength(from: offset) > 0 {
            if isRangeActive {
                rangeGeneration &+= 1
                let stale = detachRangeLocked()
                afterUnlock = { stale?.cancel() }
            }
            openEndedRangeHitEOF = false
            return .cached
        }
        if let error = _terminalError { return .failure(error) }
        if _acceptsRanges {
            afterUnlock = prepareRangeLocked(from: offset)
            return .rangeRequested
        }
        if sequentialCovers(offset) { return .waitingForSequential }
        if isSequentialEOF { return .eof }
        _fallbackReason = .unsupportedRangeSeek
        return .fallback(.unsupportedRangeSeek)
    }

    /// Blocking cached/range read used by `AudioFileOpenWithCallbacks` for non-optimized M4A files.
    /// Never runs on the main actor; wakes immediately on data arrival, error, cancellation, or timeout.
    func readBlocking(at offset: Int64, count: Int, timeout: TimeInterval = 15.0) -> BlockingReadResult {
        guard offset >= 0, count > 0 else { return .eof }
        let deadline = Date().addingTimeInterval(max(timeout, 0.05))

        condition.lock()
        defer { condition.unlock() }
        let initialCancelCount = rangeCancelCounter
        var waitingOnRange = false

        while true {
            if isClosed || rangeCancelCounter != initialCancelCount { return .cancelled }
            if let reason = _fallbackReason { return .fallback(reason) }
            if let total = _totalLength, offset >= total { return .eof }

            let target = min(Int64(count), _totalLength.map { $0 - offset } ?? Int64.max)
            let available = cachedRanges.availableLength(from: offset)
            if available >= target || (available > 0 && isSequentialEOF && _totalLength == nil) {
                do {
                    let data = try readDiskLocked(at: offset, count: Int(min(target, available)))
                    return data.isEmpty ? .eof : .bytes(data)
                } catch {
                    _terminalError = error
                    return .failure(error)
                }
            }
            if let error = _terminalError { return .failure(error) }
            if waitingOnRange, let error = _rangeError {
                _rangeError = nil
                return .failure(error)
            }

            let needed = offset + available
            if rangeCovers(needed) {
                waitingOnRange = true
            } else if _acceptsRanges {
                let prefetch = max(target - available, Self.blockingPrefetchBytes)
                let end: Int64
                if let total = _totalLength, total - needed <= Self.tailSnapToEOFThresholdBytes {
                    end = total - 1
                } else {
                    end = min(needed + prefetch - 1, _totalLength.map { $0 - 1 } ?? Int64.max)
                }
                let start = prepareRangeLocked(from: needed, through: end)
                waitingOnRange = true
                condition.unlock()
                start()
                condition.lock()
                continue
            } else if !isSequentialActive {
                _fallbackReason = .nonOptimizedContainer
                return .fallback(.nonOptimizedContainer)
            }

            if Date() >= deadline { return .failure(URLError(.timedOut)) }
            _ = condition.wait(until: deadline)
        }
    }

    // The following helpers inspect or update both transfers while holding condition.
    private func rangeCovers(_ offset: Int64) -> Bool {
        isRangeActive && offset >= rangeCursor && offset <= (rangeRequestedEnd ?? Int64.max)
    }

    private func sequentialCovers(_ offset: Int64) -> Bool {
        isSequentialActive && sequentialCursor <= offset
    }

    /// Stage the new request atomically. Cancellation and transport callbacks can run
    /// synchronously, so the caller runs the returned work only after unlocking.
    private func prepareRangeLocked(from start: Int64, through end: Int64? = nil, prefetch: Bool = false) -> () -> Void {
        rangeGeneration &+= 1
        let id = Transfer(generation: generation, range: rangeGeneration, prefetch: prefetch)
        let previous = rangeTask
        rangeTask = nil
        _rangeError = nil
        isRangeActive = true
        isRangeAccepted = false
        rangeExpectedStart = start
        rangeRequestedEnd = end
        rangeCursor = start
        openEndedRangeHitEOF = false
        let request = HTTPByteRequest(
            url: _finalURL, byteRange: HTTPByteRange(start: start, end: end),
            ifRange: _validator, acceptEncoding: "identity"
        )
        return {
            previous?.cancel()
            self.launch(request, id: id)
        }
    }

    private func detachRangeLocked() -> (any HTTPByteTask)? {
        let task = rangeTask
        rangeTask = nil
        isRangeActive = false
        isRangeAccepted = false
        return task
    }

    private func detachSequentialLocked() -> (any HTTPByteTask)? {
        let task = sequentialTask
        sequentialTask = nil
        isSequentialActive = false
        return task
    }

    /// A prepared MP3 can cover a long prefix after its original transfer ended.
    /// Resume the original transfer up to the next cached island or the end.
    func prefetchPreparedGap(from offset: Int64) {
        let launch: (() -> Void)? = withLock {
            guard !isClosed, _acceptsRanges, _terminalError == nil, _rangeError == nil, _fallbackReason == nil,
                  !isRangeActive, !isSequentialActive, let total = _totalLength,
                  offset >= 0, offset < total, let gap = cachedRanges.firstGap(in: offset..<total) else { return nil }
            let next = cachedRanges.ranges.first { $0.lowerBound > gap }
            return prepareRangeLocked(from: gap, through: next.map { $0.lowerBound - 1 }, prefetch: true)
        }
        launch?()
    }

    private func transient(_ error: Error) -> Bool {
        let ns = error as NSError
        return ns.domain == NSURLErrorDomain &&
            [NSURLErrorTimedOut, NSURLErrorNetworkConnectionLost, NSURLErrorNotConnectedToInternet].contains(ns.code)
    }

    /// A deliberate prepared seek or resume can recover once. Authentication failures stay terminal.
    @discardableResult
    func clearPreparedNetworkError() -> Bool {
        withLock {
            let errors = [_terminalError, _rangeError].compactMap { $0 }
            guard !isClosed, _acceptsRanges, !errors.isEmpty, errors.allSatisfy(transient) else { return false }
            (_terminalError, _rangeError) = (nil, nil)
            return true
        }
    }

    /// Thread-safely cancels any in-flight range request and wakes blocked `readBlocking` calls
    /// without destroying the cache file or sequential stream (used when a rapid seek supersedes an older seek).
    func cancelPendingRange() {
        condition.lock()
        rangeCancelCounter &+= 1
        rangeGeneration &+= 1
        _rangeError = nil
        let task = detachRangeLocked()
        condition.broadcast()
        condition.unlock()
        task?.cancel()
    }

    /// Wake blocked readers immediately. The decode queue can still own the cache file.
    func cancelAll() { stop(releaseCache: false) }

    /// Also close and remove the temporary file once the decoder has finished.
    func close() { stop(releaseCache: true) }

    private func stop(releaseCache: Bool) {
        condition.lock()
        isClosed = true
        generation &+= 1
        rangeGeneration &+= 1
        rangeCancelCounter &+= 1
        _rangeError = nil
        let sequential = detachSequentialLocked()
        let range = detachRangeLocked()
        let handle = releaseCache ? fileHandle : nil
        let url = releaseCache ? cacheFileURL : nil
        if releaseCache {
            fileHandle = nil
            cacheFileURL = nil
            _onBytesAvailable = nil
            _onNetworkError = nil
        }
        condition.broadcast()
        condition.unlock()

        sequential?.cancel()
        range?.cancel()
        try? handle?.close()
        if let url { StreamCacheStorage.removeFile(at: url) }
    }

    // MARK: - Transport callbacks

    /// The sequential transfer lives for the stream generation. Each new range
    /// invalidates only its predecessor, even if the transport has yet to return its task.
    private struct Transfer: Sendable {
        let generation: UInt64
        let range: UInt64?
        var prefetch = false
    }

    private func activeLocked(_ id: Transfer) -> Bool {
        guard id.generation == generation, !isClosed else { return false }
        guard let range = id.range else { return isSequentialActive }
        return isRangeActive && range == rangeGeneration
    }

    private func launch(_ request: HTTPByteRequest, id: Transfer) {
        let task = transport.start(request, callbacks: HTTPByteTaskCallbacks(
            onResponse: { [weak self] in self?.receive($0, from: id) },
            onData: { [weak self] in self?.receive($0, from: id) },
            onComplete: { [weak self] in self?.complete(id, error: $0) }
        ))
        let retained = withLock {
            guard activeLocked(id) else { return false }
            if id.range == nil { sequentialTask = task }
            else { rangeTask = task }
            return true
        }
        if !retained { task.cancel() }
    }

    private func receive(_ response: HTTPByteResponse, from id: Transfer) {
        condition.lock()
        guard activeLocked(id) else {
            condition.unlock()
            return
        }
        let cancel: (any HTTPByteTask)?
        let notify: Bool
        if id.range == nil {
            cancel = acceptSequentialLocked(response)
            notify = true
        } else {
            cancel = acceptRangeLocked(response)
            // For an accepted range, wake blocking reads but wait for bytes before
            // notifying the decoder. Rejections must be reported immediately.
            notify = !isRangeAccepted
        }
        condition.broadcast()
        condition.unlock()
        cancel?.cancel()
        if notify { onBytesAvailable?() }
    }

    private func acceptSequentialLocked(_ response: HTTPByteResponse) -> (any HTTPByteTask)? {
        _finalURL = response.finalURL
        _contentType = response.contentType
        if PlaybackEngineSupport.isHLSURL(response.finalURL) || PlaybackEngineSupport.isHLSMIMEType(response.contentType) {
            _fallbackReason = .hlsStream
        } else if PlaybackEngineSupport.isUnsupportedStreamMIMEType(response.contentType) {
            _fallbackReason = .unsupportedFormat
        } else if !(200...299).contains(response.statusCode) {
            _terminalError = URLError(response.statusCode == 404 ? .fileDoesNotExist : .badServerResponse)
        } else {
            _totalLength = response.resolvedTotalLength
            _acceptsRanges = response.acceptsRanges
            _validator = response.ifRangeValidator
            return nil
        }
        return detachSequentialLocked()
    }

    private func acceptRangeLocked(_ response: HTTPByteResponse) -> (any HTTPByteTask)? {
        // Only a matching 206 may write to the cache. Keep the sequential request
        // alive until an open-ended seek is accepted, and throughout bounded trailer reads.
        let validator = response.ifRangeValidator
        if response.statusCode == 206,
           _validator == nil || validator == nil || validator == _validator,
           let range = response.contentRange, range.start == rangeExpectedStart,
           _totalLength == nil || range.totalLength == nil || range.totalLength == _totalLength {
            isRangeAccepted = true
            _rangeError = nil
            rangeCursor = range.start
            if _totalLength == nil { _totalLength = range.totalLength }
            return rangeRequestedEnd == nil && isSequentialActive ? detachSequentialLocked() : nil
        }

        rangeGeneration &+= 1
        let rejected = detachRangeLocked()
        let canWait = sequentialCovers(rangeExpectedStart)
        if response.statusCode == 416, let total = _totalLength, rangeExpectedStart >= total {
            openEndedRangeHitEOF = true
        } else if [200, 206, 412, 416].contains(response.statusCode) {
            // Ignored Range or mismatched validator. A trailer read cannot wait
            // for a full download, but a forward seek may still arrive sequentially.
            _acceptsRanges = false
            if rangeRequestedEnd != nil { _fallbackReason = .nonOptimizedContainer }
            else if !canWait { _fallbackReason = .unsupportedRangeSeek }
        } else {
            let error = URLError(response.statusCode == 404 ? .fileDoesNotExist : .badServerResponse)
            _rangeError = error
            if !canWait { _terminalError = error }
        }
        return rejected
    }

    private func receive(_ data: Data, from id: Transfer) {
        guard !data.isEmpty else { return }
        var cancel: (any HTTPByteTask)?
        condition.lock()
        guard activeLocked(id), id.range == nil || isRangeAccepted else {
            condition.unlock()
            return
        }
        do {
            let offset = id.range == nil ? sequentialCursor : rangeCursor
            try writeDiskLocked(data, at: offset)
            let end = offset + Int64(data.count)
            cachedRanges.insert(offset..<end)
            if id.range == nil { sequentialCursor = end }
            else { rangeCursor = end }
        } catch {
            _terminalError = error
            cancel = id.range == nil ? detachSequentialLocked() : detachRangeLocked()
        }
        condition.broadcast()
        condition.unlock()
        cancel?.cancel()
        onBytesAvailable?()
    }

    private func complete(_ id: Transfer, error: Error?) {
        condition.lock()
        guard activeLocked(id) else {
            condition.unlock()
            return
        }
        let accepted = isRangeAccepted
        if id.range == nil { _ = detachSequentialLocked() }
        else { _ = detachRangeLocked() }

        var networkFailure: Failure?
        if let error {
            if (error as? URLError)?.code != .cancelled {
                if id.range != nil { _rangeError = error }
                // A failed speculative request must leave one ordinary demand read at the gap.
                if !isSequentialActive && !(id.prefetch && transient(error)) { _terminalError = error }
                let failure = Failure(error)
                if failure.isNetwork { networkFailure = failure }
            }
        } else if id.range == nil {
            isSequentialEOF = true
            if _totalLength == nil { _totalLength = sequentialCursor }
        } else if !accepted {
            _rangeError = URLError(.badServerResponse)
        } else if rangeRequestedEnd == nil {
            openEndedRangeHitEOF = true
            if _totalLength == nil { _totalLength = rangeCursor }
        } else if rangeCursor <= rangeExpectedStart {
            _rangeError = URLError(.badServerResponse)
        }
        condition.broadcast()
        condition.unlock()
        if let networkFailure { onNetworkError?(networkFailure) }
        onBytesAvailable?()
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
        if let total = _totalLength, offset >= total { return true }
        return (isSequentialEOF && offset >= sequentialCursor) || (openEndedRangeHitEOF && offset >= rangeCursor)
    }

    private func withLock<T>(_ body: () -> T) -> T {
        condition.lock()
        defer { condition.unlock() }
        return body()
    }
}
