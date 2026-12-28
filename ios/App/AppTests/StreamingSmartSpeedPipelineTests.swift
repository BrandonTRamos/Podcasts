import AVFoundation
import CoreMedia
import Foundation
import Synchronization
import XCTest

/// Deterministic in-memory `SampleBufferSink` for end-to-end streaming pipeline tests.
private final class StreamingTestSampleBufferSink: SampleBufferSink, @unchecked Sendable {
    private struct PeriodicObserver {
        let id: UUID
        let queue: DispatchQueue
        let block: @Sendable (CMTime) -> Void
    }

    private struct BoundaryObserver {
        let id: UUID
        let time: CMTime
        let queue: DispatchQueue
        let block: @Sendable () -> Void
        var fired: Bool = false
    }

    private let lock = NSLock()
    private var _currentTime: CMTime = .zero
    private var _rate: Float = 0
    private var _isReadyForMoreMediaData: Bool = true
    private var _status: SampleBufferSinkStatus = .rendering
    private var _error: Error?

    private var _onAutomaticFlush: (@Sendable (CMTime) -> Void)?
    private var _onFailure: (@Sendable (Error?) -> Void)?

    private var pullQueue: DispatchQueue?
    private var pullBlock: (@Sendable () -> Void)?
    private var pullRequest = 0
    private var periodicObservers: [PeriodicObserver] = []
    private var boundaryObservers: [BoundaryObserver] = []
    private var _enqueuedBuffers: [CMSampleBuffer] = []
    private var _preparedFormats: [PCMFormat] = []
    private var _flushCount: Int = 0

    var currentTime: CMTime { lock.withLock { _currentTime } }
    var rate: Float { lock.withLock { _rate } }
    var isReadyForMoreMediaData: Bool { lock.withLock { _isReadyForMoreMediaData } }
    var status: SampleBufferSinkStatus { lock.withLock { _status } }
    var error: Error? { lock.withLock { _error } }
    var preparedFormats: [PCMFormat] { lock.withLock { _preparedFormats } }
    var flushCount: Int { lock.withLock { _flushCount } }

    var onAutomaticFlush: (@Sendable (CMTime) -> Void)? {
        get { lock.withLock { _onAutomaticFlush } }
        set { lock.withLock { _onAutomaticFlush = newValue } }
    }

    var onFailure: (@Sendable (Error?) -> Void)? {
        get { lock.withLock { _onFailure } }
        set { lock.withLock { _onFailure = newValue } }
    }

    var totalEnqueuedFrames: Int {
        lock.withLock {
            _enqueuedBuffers.reduce(0) { $0 + CMSampleBufferGetNumSamples($1) }
        }
    }

    var latestBoundaryTime: CMTime? {
        lock.withLock { boundaryObservers.last?.time }
    }

    func snapshotEnqueuedBuffers() -> [CMSampleBuffer] {
        lock.withLock { _enqueuedBuffers }
    }

    func snapshotEnqueuedChannels() -> [[Float]] {
        let buffers = snapshotEnqueuedBuffers()
        var combined: [[Float]] = []
        for sbuf in buffers {
            guard let channels = PCMSampleBufferBuilder.extractChannels(from: sbuf) else { continue }
            if combined.isEmpty {
                combined = channels
            } else if combined.count == channels.count {
                for ch in 0..<channels.count {
                    combined[ch].append(contentsOf: channels[ch])
                }
            }
        }
        return combined
    }

    func prepare(for format: PCMFormat) {
        lock.withLock { _preparedFormats.append(format) }
    }

    func enqueue(_ sampleBuffer: CMSampleBuffer) {
        lock.withLock { _enqueuedBuffers.append(sampleBuffer) }
    }

    func requestMediaDataWhenReady(on queue: DispatchQueue, using block: @escaping @Sendable () -> Void) {
        let request = lock.withLock {
            pullQueue = queue
            pullBlock = block
            pullRequest += 1
            return pullRequest
        }
        serve(request)
    }

    /// AVFoundation calls again and again while it has room, until told to stop, even if nothing was enqueued.
    private func serve(_ request: Int) {
        guard let queue = lock.withLock({ pullRequest == request ? pullQueue : nil }) else { return }
        queue.async { [weak self] in
            guard let self else { return }
            let block = self.lock.withLock { () -> (@Sendable () -> Void)? in
                guard self.pullRequest == request, self._isReadyForMoreMediaData, let block = self.pullBlock else { return nil }
                return block
            }
            block?()
            queue.asyncAfter(deadline: .now() + 0.001) { self.serve(request) }
        }
    }

    func stopRequestingMediaData() {
        lock.withLock {
            pullQueue = nil
            pullBlock = nil
        }
    }

    func flush() {
        lock.withLock {
            _flushCount += 1
            _enqueuedBuffers.removeAll()
        }
    }

    func setRate(_ rate: Float, time: CMTime) {
        lock.withLock {
            _rate = rate
            if time.isValid {
                _currentTime = time
            }
        }
    }

    func addPeriodicTimeObserver(
        forInterval interval: CMTime,
        queue: DispatchQueue,
        using block: @escaping @Sendable (CMTime) -> Void
    ) -> Any {
        let id = UUID()
        lock.withLock { periodicObservers.append(PeriodicObserver(id: id, queue: queue, block: block)) }
        return id
    }

    func addBoundaryTimeObserver(
        forTime time: CMTime,
        queue: DispatchQueue,
        using block: @escaping @Sendable () -> Void
    ) -> Any {
        let id = UUID()
        lock.withLock { boundaryObservers.append(BoundaryObserver(id: id, time: time, queue: queue, block: block)) }
        return id
    }

    func removeTimeObserver(_ token: Any) {
        guard let id = token as? UUID else { return }
        lock.withLock {
            periodicObservers.removeAll { $0.id == id }
            boundaryObservers.removeAll { $0.id == id }
        }
    }

    func rebuild() {
        lock.withLock {
            _rate = 0
            _currentTime = .zero
            _enqueuedBuffers.removeAll()
            periodicObservers.removeAll()
            boundaryObservers.removeAll()
            pullQueue = nil
            pullBlock = nil
        }
    }

    func advanceClock(to renderSeconds: Double, timescale: CMTimeScale = 44_100) {
        advanceClock(to: CMTime(seconds: renderSeconds, preferredTimescale: timescale))
    }

    func advanceClock(to target: CMTime) {
        let (periodic, boundaries, pull): ([PeriodicObserver], [BoundaryObserver], (DispatchQueue, @Sendable () -> Void)?) = lock.withLock {
            _currentTime = target
            var crossed: [BoundaryObserver] = []
            for idx in boundaryObservers.indices {
                if !boundaryObservers[idx].fired && CMTimeCompare(target, boundaryObservers[idx].time) >= 0 {
                    boundaryObservers[idx].fired = true
                    crossed.append(boundaryObservers[idx])
                }
            }
            let pullPair: (DispatchQueue, @Sendable () -> Void)? = (pullQueue != nil && pullBlock != nil)
                ? (pullQueue!, pullBlock!)
                : nil
            return (periodicObservers, crossed, pullPair)
        }
        for obs in periodic {
            obs.queue.async { obs.block(target) }
        }
        if let (q, b) = pull {
            q.async { b() }
        }
        for obs in boundaries {
            obs.queue.async { obs.block() }
        }
    }
}

@MainActor
private final class StubStreamingStandardEngine: PlaybackEngine {
    let kind: PlaybackEngineKind = .standard
    var callbacks = PlaybackEngineCallbacks()
    var currentTime: Double = .nan
    var duration: Double?
    var bufferedSeconds: Double?
    var transportStatus: PlaybackEngineTransportStatus = .paused
    var isOutOfAudio: Bool = false
    var isReady: Bool = false
    var hasLoadedMedia: Bool = false
    var hasFailedLoad: Bool = false
    var isRateNonZero: Bool = false

    private(set) var loadedSources: [PlaybackEngineSource] = []

    func load(source: PlaybackEngineSource, at position: Double, generation: Int) {
        loadedSources.append(source)
        currentTime = position
        hasLoadedMedia = true
    }

    func play(atRate baseSpeed: Float) {
        transportStatus = .playing
        isRateNonZero = true
    }

    func pause() {
        transportStatus = .paused
        isRateNonZero = false
    }

    func seek(to seconds: Double, completion: @escaping @MainActor (Bool) -> Void) {
        currentTime = seconds
        completion(true)
    }

    func setBaseSpeed(_ baseSpeed: Float) {}
    func setAudioEffects(_ effects: PlaybackEngineEffects) {}
    func unload() {
        hasLoadedMedia = false
        currentTime = .nan
        transportStatus = .paused
        isRateNonZero = false
    }
    func resetAfterMediaServicesReset() { unload() }
}

@MainActor
final class StreamingSmartSpeedPipelineTests: XCTestCase {
    private var tempCacheDir: URL!

    override func setUpWithError() throws {
        tempCacheDir = FileManager.default.temporaryDirectory
            .appending(path: "TinCanStreamingPipelineTests-\(UUID().uuidString)", directoryHint: .isDirectory)
        try FileManager.default.createDirectory(at: tempCacheDir, withIntermediateDirectories: true)
    }

    override func tearDownWithError() throws {
        if let tempCacheDir {
            try? FileManager.default.removeItem(at: tempCacheDir)
        }
    }

    private func waitUntil(
        timeout: TimeInterval = 5.0,
        condition: @escaping @MainActor () -> Bool
    ) async throws {
        let deadline = Date().addingTimeInterval(timeout)
        while !condition() {
            if Date() >= deadline {
                XCTFail("Timed out waiting for condition")
                throw URLError(.timedOut)
            }
            try await Task.sleep(nanoseconds: 15_000_000)
        }
    }

    private func makeEngine(
        sink: StreamingTestSampleBufferSink,
        transport: ScriptedHTTPByteTransport,
        targetBufferDepthSeconds: Double = 10.0,
        startupBytesThreshold: Int = StreamingPCMSource.defaultStartupBytesThreshold
    ) -> SampleBufferPlaybackEngine {
        let cacheDir = tempCacheDir!
        return SampleBufferPlaybackEngine(
            sink: sink,
            sourceFactory: { source in
                if source.isCopy || source.url.isFileURL {
                    return LocalFilePCMSource(url: source.url)
                }
                return StreamingPCMSource(
                    url: source.prepared?.cacheURL ?? source.url,
                    transport: transport,
                    cacheDirectory: cacheDir,
                    startupBytesThreshold: startupBytesThreshold
                )
            },
            targetBufferDepthSeconds: targetBufferDepthSeconds
        )
    }

    private func cacheFileNames() -> [String] {
        (try? FileManager.default.contentsOfDirectory(atPath: tempCacheDir.path)) ?? []
    }

    private func rmsDb(_ samples: [Float]) -> Double {
        guard !samples.isEmpty else { return -.infinity }
        var sumSq = 0.0
        for s in samples {
            let d = Double(s)
            sumSq += d * d
        }
        let rms = sqrt(sumSq / Double(samples.count))
        return 20.0 * log10(max(rms, 1e-12))
    }

    // MARK: - 1. Fast chunked startup before full download

    func testChunkedCBRMP3StartsPromptlyAfterInitialBytesBeforeFullDownloadAndTrimsSilences() async throws {
        let mp3Data = try SyntheticAudioFixtures.cbr96kMP3Data()
        XCTAssertGreaterThan(mp3Data.count, 64 * 1024)

        let transport = ScriptedHTTPByteTransport()
        let sink = StreamingTestSampleBufferSink()
        let engine = makeEngine(sink: sink, transport: transport, targetBufferDepthSeconds: 10.0)
        defer { engine.unload() }

        var readyInfo: PlaybackEngineReadyInfo?
        var endedGenerations: [Int] = []
        engine.callbacks.onReady = { _, info, _ in readyInfo = info }
        engine.callbacks.onEnded = { gen, _ in endedGenerations.append(gen) }

        let streamURL = URL(string: "https://cdn.example.com/episodes/cbr-chunked.mp3")!
        engine.setBaseSpeed(1.0)
        engine.setAudioEffects(PlaybackEngineEffects(voiceBoost: false, smartSpeed: true))
        engine.load(source: PlaybackEngineSource(url: streamURL, isCopy: false), at: 0, generation: 1)
        engine.play(atRate: 1.0)

        try await waitUntil { transport.tasks.count == 1 }
        let seqTask = transport.tasks[0]
        XCTAssertEqual(seqTask.request.acceptEncoding, "identity")

        // Deliver ONLY the first 36 KB (< 50% of the 72.4 KB episode) without finishing the stream!
        let initialSliceSize = 36 * 1024
        transport.dispatch {
            seqTask.sendResponse(HTTPByteResponse(
                statusCode: 200,
                finalURL: streamURL,
                contentLength: Int64(mp3Data.count),
                acceptsRanges: true,
                contentType: "audio/mpeg",
                eTag: "\"cbr-v1\""
            ))
            seqTask.sendData(mp3Data.subdata(in: 0..<initialSliceSize))
        }

        // Playback MUST become ready, start playing, and emit trimmed PCM BEFORE the rest of the file arrives!
        try await waitUntil { readyInfo != nil && engine.transportStatus == .playing && sink.totalEnqueuedFrames > 0 }

        XCTAssertEqual(try XCTUnwrap(readyInfo?.duration), 6.0, accuracy: 0.25)
        XCTAssertEqual(sink.preparedFormats, [PCMFormat(sampleRate: 44_100, channelCount: 1)])
        XCTAssertFalse(seqTask.isCompleted)
        XCTAssertNil(sink.latestBoundaryTime)

        // Now deliver the remaining bytes in chunks and close the HTTP stream.
        transport.dispatch {
            var offset = initialSliceSize
            while offset < mp3Data.count {
                let end = min(offset + 12 * 1024, mp3Data.count)
                seqTask.sendData(mp3Data.subdata(in: offset..<end))
                offset = end
            }
            seqTask.finish()
        }

        try await waitUntil { sink.latestBoundaryTime != nil }
        let finalBoundary = try XCTUnwrap(sink.latestBoundaryTime)

        // 6.00 s episode with two sustained silences (1.50 s + 1.20 s -> ~2.26 s trimmed at 1.0x)
        // and one short 0.14 s pause (untouched) => rendered duration ~3.74 s.
        XCTAssertEqual(finalBoundary.seconds, 3.74, accuracy: 0.25)

        // Verify strictly monotonic CMSampleBuffer presentation timestamps.
        let buffers = sink.snapshotEnqueuedBuffers()
        var expectedPTS: Int64 = 0
        for sbuf in buffers {
            let pts = CMSampleBufferGetPresentationTimeStamp(sbuf)
            XCTAssertEqual(pts.value, expectedPTS)
            expectedPTS += Int64(CMSampleBufferGetNumSamples(sbuf))
        }
        XCTAssertEqual(finalBoundary.value, expectedPTS)

        // Advance clock to EOF -> fires `onEnded`.
        sink.advanceClock(to: finalBoundary.seconds + 0.05)
        try await waitUntil { endedGenerations == [1] }

        // Stretch summary records real trimmed seconds and cuts.
        let summary = try XCTUnwrap(engine.takeStretchSummary(at: Date()))
        XCTAssertEqual(summary.engine, .sampleBuffer)
        XCTAssertGreaterThan(summary.trimmedSeconds, 1.8)
        XCTAssertGreaterThanOrEqual(summary.cuts, 2)
    }

    // MARK: - 2. Cache reuse on pause, rewind, and backward seek (zero extra HTTP requests)

    func testPauseRewindAndBackwardSeekReuseLocalCacheWithZeroExtraHTTPRequests() async throws {
        let mp3Data = try SyntheticAudioFixtures.cbr96kMP3Data()
        let transport = ScriptedHTTPByteTransport()
        let sink = StreamingTestSampleBufferSink()
        let engine = makeEngine(sink: sink, transport: transport, targetBufferDepthSeconds: 10.0)
        defer { engine.unload() }

        let streamURL = URL(string: "https://cdn.example.com/episodes/cached-rewind.mp3")!
        transport.onStart = { task in
            task.sendResponse(HTTPByteResponse(
                statusCode: 200,
                finalURL: streamURL,
                contentLength: Int64(mp3Data.count),
                acceptsRanges: true,
                contentType: "audio/mpeg",
                eTag: "\"dai-1\""
            ))
            task.sendData(mp3Data)
            task.finish()
        }

        var ready = false
        engine.callbacks.onReady = { _, _, _ in ready = true }
        engine.setBaseSpeed(1.0)
        engine.setAudioEffects(PlaybackEngineEffects(voiceBoost: false, smartSpeed: true))
        engine.load(source: PlaybackEngineSource(url: streamURL, isCopy: false), at: 0, generation: 1)
        engine.play(atRate: 1.0)

        try await waitUntil { ready && engine.transportStatus == .playing && sink.latestBoundaryTime != nil }
        XCTAssertEqual(transport.requests.count, 1)

        // Pause, rewind to 0.25 s, resume, then seek back to 1.0 s -> MUST stay at 1 HTTP request total!
        engine.pause()
        try await waitUntil { engine.transportStatus == .paused }

        var firstSeekDone = false
        engine.seek(to: 0.25) { ok in firstSeekDone = ok }
        try await waitUntil { firstSeekDone }
        XCTAssertEqual(engine.currentTime, 0.25, accuracy: 0.15)
        XCTAssertEqual(transport.requests.count, 1)

        engine.play(atRate: 1.0)
        try await waitUntil { engine.transportStatus == .playing }

        var secondSeekDone = false
        engine.seek(to: 1.0) { ok in secondSeekDone = ok }
        try await waitUntil { secondSeekDone && sink.totalEnqueuedFrames > 0 }
        XCTAssertEqual(engine.currentTime, 1.0, accuracy: 0.15)
        XCTAssertEqual(transport.requests.count, 1)
    }

    // MARK: - 3. Forward HTTP Range seeking with If-Range validator

    func testForwardSeekPastBufferedBytesIssuesHTTPRangeWithIfRangeAndAnchorsTimeline() async throws {
        let mp3Data = try SyntheticAudioFixtures.cbr96kMP3Data()
        let transport = ScriptedHTTPByteTransport()
        let sink = StreamingTestSampleBufferSink()
        let engine = makeEngine(sink: sink, transport: transport, targetBufferDepthSeconds: 10.0)
        defer { engine.unload() }

        let streamURL = URL(string: "https://cdn.example.com/episodes/range-seek.mp3")!
        let initialSliceSize = 36 * 1024

        transport.onStart = { task in
            if let byteRange = task.request.byteRange {
                let start = Int(byteRange.start)
                let end = byteRange.end.map { min(Int($0), mp3Data.count - 1) } ?? (mp3Data.count - 1)
                let slice = mp3Data.subdata(in: start..<(end + 1))
                task.sendResponse(HTTPByteResponse(
                    statusCode: 206,
                    finalURL: streamURL,
                    contentLength: Int64(slice.count),
                    contentRange: HTTPContentRange(start: Int64(start), end: Int64(end), totalLength: Int64(mp3Data.count)),
                    acceptsRanges: true,
                    contentType: "audio/mpeg",
                    eTag: "\"ep-etag-1\""
                ))
                task.sendData(slice)
                task.finish()
            } else {
                // Deliver only the first 36 KB (~3.0 s) on the sequential stream.
                task.sendResponse(HTTPByteResponse(
                    statusCode: 200,
                    finalURL: streamURL,
                    contentLength: Int64(mp3Data.count),
                    acceptsRanges: true,
                    contentType: "audio/mpeg",
                    eTag: "\"ep-etag-1\""
                ))
                task.sendData(mp3Data.subdata(in: 0..<initialSliceSize))
            }
        }

        var ready = false
        var ended = false
        engine.callbacks.onReady = { _, _, _ in ready = true }
        engine.callbacks.onEnded = { _, _ in ended = true }

        engine.setBaseSpeed(1.0)
        engine.setAudioEffects(PlaybackEngineEffects(voiceBoost: false, smartSpeed: true))
        engine.load(source: PlaybackEngineSource(url: streamURL, isCopy: false), at: 0, generation: 1)
        engine.play(atRate: 1.0)

        try await waitUntil { ready && engine.transportStatus == .playing && sink.totalEnqueuedFrames > 0 }
        XCTAssertEqual(transport.requests.count, 1)

        // Seek forward to 4.7 s (past the 36 KB / ~3.0 s buffered prefix!).
        var seekFinished = false
        engine.seek(to: 4.7) { ok in seekFinished = ok }

        try await waitUntil { seekFinished && transport.requests.count == 2 && sink.latestBoundaryTime != nil }

        let rangeRequest = transport.requests[1]
        XCTAssertNotNil(rangeRequest.byteRange)
        XCTAssertGreaterThan(try XCTUnwrap(rangeRequest.byteRange?.start), Int64(initialSliceSize))
        XCTAssertEqual(rangeRequest.ifRange, "\"ep-etag-1\"")
        XCTAssertEqual(rangeRequest.acceptEncoding, "identity")

        // Timeline anchors accurately to ~4.7 s and finishes cleanly at EOF!
        XCTAssertEqual(engine.currentTime, 4.7, accuracy: 0.25)
        let boundary = try XCTUnwrap(sink.latestBoundaryTime)
        XCTAssertEqual(boundary.seconds, 1.3, accuracy: 0.35)

        sink.advanceClock(to: boundary.seconds + 0.05)
        try await waitUntil { ended }
    }

    // MARK: - 4. Non-Range host forward seek & validator mismatch degradation

    func testNonRangeHostForwardSeekWaitsForSequentialArrivalWithoutCorruptingFrames() async throws {
        let mp3Data = try SyntheticAudioFixtures.cbr96kMP3Data()
        let transport = ScriptedHTTPByteTransport()
        let sink = StreamingTestSampleBufferSink()
        let engine = makeEngine(sink: sink, transport: transport, targetBufferDepthSeconds: 10.0)
        defer { engine.unload() }

        let streamURL = URL(string: "https://cdn.example.com/episodes/no-range-host.mp3")!
        let initialSliceSize = 36 * 1024

        var ready = false
        var ended = false
        engine.callbacks.onReady = { _, _, _ in ready = true }
        engine.callbacks.onEnded = { _, _ in ended = true }

        engine.setBaseSpeed(1.0)
        engine.setAudioEffects(PlaybackEngineEffects(voiceBoost: false, smartSpeed: true))
        engine.load(source: PlaybackEngineSource(url: streamURL, isCopy: false), at: 0, generation: 1)
        engine.play(atRate: 1.0)

        try await waitUntil { transport.tasks.count == 1 }
        let seqTask = transport.tasks[0]
        transport.dispatch {
            seqTask.sendResponse(HTTPByteResponse(
                statusCode: 200,
                finalURL: streamURL,
                contentLength: Int64(mp3Data.count),
                acceptsRanges: false,
                contentType: "audio/mpeg"
            ))
            seqTask.sendData(mp3Data.subdata(in: 0..<initialSliceSize))
        }

        try await waitUntil { ready && engine.transportStatus == .playing }

        // Forward seek past buffered prefix on a non-Range host -> ZERO Range requests issued!
        var seekFinished = false
        engine.seek(to: 4.7) { ok in seekFinished = ok }
        try await waitUntil { seekFinished }
        XCTAssertEqual(transport.requests.count, 1)

        // Deliver the rest of the sequential stream -> playback resumes cleanly and reaches EOF!
        transport.dispatch {
            seqTask.sendData(mp3Data.subdata(in: initialSliceSize..<mp3Data.count))
            seqTask.finish()
        }

        try await waitUntil { sink.latestBoundaryTime != nil && engine.transportStatus == .playing }
        XCTAssertEqual(transport.requests.count, 1)
        XCTAssertEqual(engine.currentTime, 4.7, accuracy: 0.25)

        let channels = sink.snapshotEnqueuedChannels()
        XCTAssertEqual(channels.count, 1)
        XCTAssertTrue(channels[0].allSatisfy(\.isFinite))

        let boundary = try XCTUnwrap(sink.latestBoundaryTime)
        sink.advanceClock(to: boundary.seconds + 0.05)
        try await waitUntil { ended }
    }

    func testValidatorMismatchAfterSequentialEndedFallsBackSilentlyToStandardEngine() async throws {
        let mp3Data = try SyntheticAudioFixtures.cbr96kMP3Data()
        let transport = ScriptedHTTPByteTransport()
        let sink = StreamingTestSampleBufferSink()
        let custom = makeEngine(sink: sink, transport: transport, targetBufferDepthSeconds: 10.0)
        let standard = StubStreamingStandardEngine()
        let coordinator = DualEngineCoordinator(
            standardEngine: standard,
            makeCustomEngine: { custom },
            customEngineAvailability: { _ in .supported }
        )
        defer { coordinator.unload() }

        final class RangeCounter: @unchecked Sendable {
            private let lock = NSLock()
            private var count = 0
            func next() -> Int {
                lock.withLock {
                    count += 1
                    return count
                }
            }
        }

        let streamURL = URL(string: "https://cdn.example.com/secret-token/dai-mismatch.mp3")!
        let initialSliceSize = 36 * 1024
        let rangeCounter = RangeCounter()
        transport.onStart = { task in
            if let byteRange = task.request.byteRange {
                if rangeCounter.next() == 1 {
                    // First Range seek succeeds (206) -> cancels sequential stream.
                    let start = Int(byteRange.start)
                    let slice = mp3Data.subdata(in: start..<mp3Data.count)
                    task.sendResponse(HTTPByteResponse(
                        statusCode: 206,
                        finalURL: streamURL,
                        contentLength: Int64(slice.count),
                        contentRange: HTTPContentRange(start: Int64(start), end: Int64(mp3Data.count - 1), totalLength: Int64(mp3Data.count)),
                        acceptsRanges: true,
                        contentType: "audio/mpeg",
                        eTag: "\"v1\""
                    ))
                    task.sendData(slice)
                    task.finish()
                } else {
                    // Second Range seek hits If-Range mismatch (server returns 200 OK for changed DAI asset).
                    task.sendResponse(HTTPByteResponse(
                        statusCode: 200,
                        finalURL: streamURL,
                        contentLength: Int64(mp3Data.count),
                        acceptsRanges: true,
                        contentType: "audio/mpeg",
                        eTag: "\"v2\""
                    ))
                }
            } else {
                task.sendResponse(HTTPByteResponse(
                    statusCode: 200,
                    finalURL: streamURL,
                    contentLength: Int64(mp3Data.count),
                    acceptsRanges: true,
                    contentType: "audio/mpeg",
                    eTag: "\"v1\""
                ))
                task.sendData(mp3Data.subdata(in: 0..<initialSliceSize))
            }
        }

        var ready = false
        var fallbackLogs: [LogDetails] = []
        coordinator.callbacks.onReady = { _, _, _ in ready = true }
        coordinator.onFallbackLogged = { details, _ in fallbackLogs.append(details) }

        _ = coordinator.setAudioEffects(PlaybackEngineEffects(voiceBoost: false, smartSpeed: true))
        _ = coordinator.load(source: PlaybackEngineSource(url: streamURL, isCopy: false), at: 0)
        coordinator.play(atRate: 1.0)
        try await waitUntil { ready }

        // Seek 1 -> 5.0 s (206 cancels sequential, leaves 3.0..5.0 s uncached).
        var seek1Done = false
        coordinator.seek(to: 5.0) { ok in seek1Done = ok }
        try await waitUntil { seek1Done && sink.latestBoundaryTime != nil }

        // Seek 2 -> 3.6 s (uncached gap, hits 200 validator mismatch -> clean silent fallback to standard!).
        coordinator.seek(to: 3.6) { _ in }
        try await waitUntil { coordinator.activeKind == .standard }

        XCTAssertEqual(fallbackLogs.count, 1)
        XCTAssertTrue(fallbackLogs[0].text.contains("reason=unsupported-range-seek"))
        XCTAssertFalse(fallbackLogs[0].text.contains("secret-token"))
        XCTAssertEqual(standard.loadedSources.count, 1)
    }

    // MARK: - 5. VBR MP3, Fast-Start M4A/AAC, and ADTS AAC

    func testVBRMP3FastStartM4AAndADTSAACStreamAndTrimCleanly() async throws {
        let cases: [(name: String, data: Data, mime: String, ext: String, expectedChannels: UInt32)] = [
            ("vbr-mp3", try SyntheticAudioFixtures.vbrMP3Data(), "audio/mpeg", "mp3", 1),
            ("faststart-m4a", try SyntheticAudioFixtures.stereo44kM4AData(), "audio/mp4", "m4a", 2),
            ("adts-aac", try SyntheticAudioFixtures.adtsAACData(), "audio/aac", "aac", 1)
        ]

        for testCase in cases {
            let transport = ScriptedHTTPByteTransport()
            let sink = StreamingTestSampleBufferSink()
            let engine = makeEngine(sink: sink, transport: transport, targetBufferDepthSeconds: 10.0)
            defer { engine.unload() }

            let url = URL(string: "https://cdn.example.com/\(testCase.name).\(testCase.ext)")!
            transport.onStart = { task in
                task.sendResponse(HTTPByteResponse(
                    statusCode: 200,
                    finalURL: url,
                    contentLength: Int64(testCase.data.count),
                    acceptsRanges: true,
                    contentType: testCase.mime
                ))
                // Deliver in 8 KB chunks to exercise progressive parsing.
                var offset = 0
                while offset < testCase.data.count {
                    let end = min(offset + 8192, testCase.data.count)
                    task.sendData(testCase.data.subdata(in: offset..<end))
                    offset = end
                }
                task.finish()
            }

            var ready = false
            var ended = false
            engine.callbacks.onReady = { _, _, _ in ready = true }
            engine.callbacks.onEnded = { _, _ in ended = true }

            engine.setBaseSpeed(1.0)
            engine.setAudioEffects(PlaybackEngineEffects(voiceBoost: false, smartSpeed: true))
            engine.load(source: PlaybackEngineSource(url: url, isCopy: false), at: 0, generation: 1)
            engine.play(atRate: 1.0)

            try await waitUntil { ready && sink.latestBoundaryTime != nil }
            XCTAssertEqual(
                sink.preparedFormats,
                [PCMFormat(sampleRate: 44_100, channelCount: testCase.expectedChannels)],
                "Format mismatch for \(testCase.name)"
            )

            let summary = try XCTUnwrap(engine.takeStretchSummary(at: Date()), "Expected trim summary for \(testCase.name)")
            XCTAssertGreaterThan(summary.trimmedSeconds, 1.5, "Expected sustained silences trimmed for \(testCase.name)")
            XCTAssertGreaterThanOrEqual(summary.cuts, 2, "Expected >= 2 silence cuts for \(testCase.name)")

            let boundary = try XCTUnwrap(sink.latestBoundaryTime)
            sink.advanceClock(to: boundary.seconds + 0.05)
            try await waitUntil { ended }
        }
    }

    // MARK: - 6. Non-optimized M4A (moov at EOF) tail range fetch & fallback

    func testNonOptimizedM4ASucceedsViaTailRangeFetchAndCallbacksWhenRangeAvailable() async throws {
        let m4aData = try SyntheticAudioFixtures.nonOptimizedM4AData()
        let transport = ScriptedHTTPByteTransport()
        let sink = StreamingTestSampleBufferSink()
        // Use a realistic 1.5 s buffer depth so initial open decodes strictly from the first 36 KB
        // while `moov` at EOF (byte 49,647) is fetched deterministically via tail HTTP Range!
        let engine = makeEngine(sink: sink, transport: transport, targetBufferDepthSeconds: 1.5)
        defer { engine.unload() }

        let streamURL = URL(string: "https://cdn.example.com/episodes/moov-at-eof.m4a")!
        let initialSliceSize = 36 * 1024

        final class SeqHolder: @unchecked Sendable {
            private let lock = NSLock()
            private var task: ScriptedHTTPByteTransport.ScriptedTask?
            func set(_ t: ScriptedHTTPByteTransport.ScriptedTask) { lock.withLock { task = t } }
            func get() -> ScriptedHTTPByteTransport.ScriptedTask? { lock.withLock { task } }
        }
        let seqHolder = SeqHolder()

        transport.onStart = { task in
            if let byteRange = task.request.byteRange {
                let start = Int(byteRange.start)
                let end = byteRange.end.map { min(Int($0), m4aData.count - 1) } ?? (m4aData.count - 1)
                let slice = m4aData.subdata(in: start..<(end + 1))
                task.sendResponse(HTTPByteResponse(
                    statusCode: 206,
                    finalURL: streamURL,
                    contentLength: Int64(slice.count),
                    contentRange: HTTPContentRange(start: Int64(start), end: Int64(end), totalLength: Int64(m4aData.count)),
                    acceptsRanges: true,
                    contentType: "audio/mp4",
                    eTag: "\"m4a-tail-1\""
                ))
                task.sendData(slice)
                task.finish()
            } else {
                // Deliver ONLY the initial 36 KB (ftyp + mdat prefix, BEFORE moov at 49,647!).
                seqHolder.set(task)
                task.sendResponse(HTTPByteResponse(
                    statusCode: 200,
                    finalURL: streamURL,
                    contentLength: Int64(m4aData.count),
                    acceptsRanges: true,
                    contentType: "audio/mp4",
                    eTag: "\"m4a-tail-1\""
                ))
                task.sendData(m4aData.subdata(in: 0..<initialSliceSize))
            }
        }

        var readyInfo: PlaybackEngineReadyInfo?
        var ended = false
        engine.callbacks.onReady = { _, info, _ in readyInfo = info }
        engine.callbacks.onEnded = { _, _ in ended = true }

        engine.setBaseSpeed(1.0)
        engine.setAudioEffects(PlaybackEngineEffects(voiceBoost: false, smartSpeed: true))
        engine.load(source: PlaybackEngineSource(url: streamURL, isCopy: false), at: 0, generation: 1)
        engine.play(atRate: 1.0)

        try await waitUntil { readyInfo != nil && engine.transportStatus == .playing && sink.totalEnqueuedFrames > 0 }

        // Verify a tail HTTP Range request carrying If-Range was issued to read `moov` at EOF
        // BEFORE the rest of the sequential stream was ever delivered!
        let rangeRequests = transport.requests.filter { $0.byteRange != nil }
        XCTAssertGreaterThanOrEqual(rangeRequests.count, 1)
        let firstRange = try XCTUnwrap(rangeRequests.first)
        XCTAssertEqual(firstRange.ifRange, "\"m4a-tail-1\"")
        XCTAssertEqual(try XCTUnwrap(readyInfo?.duration), 6.0, accuracy: 0.25)

        // Deliver the remaining sequential bytes and advance the clock to drain to EOF.
        let seqTask = try XCTUnwrap(seqHolder.get())
        transport.dispatch {
            seqTask.sendData(m4aData.subdata(in: initialSliceSize..<m4aData.count))
            seqTask.finish()
        }

        var cursor = 0.0
        while sink.latestBoundaryTime == nil && cursor < 6.0 {
            cursor += 0.5
            sink.advanceClock(to: cursor)
            try await Task.sleep(nanoseconds: 25_000_000)
        }
        try await waitUntil { sink.latestBoundaryTime != nil }

        let summary = try XCTUnwrap(engine.takeStretchSummary(at: Date()))
        XCTAssertGreaterThan(summary.trimmedSeconds, 1.5)

        let boundary = try XCTUnwrap(sink.latestBoundaryTime)
        sink.advanceClock(to: boundary.seconds + 0.05)
        try await waitUntil { ended }
    }

    func testNonOptimizedM4AFallsBackSilentlyWhenRangeUnavailable() async throws {
        let m4aData = try SyntheticAudioFixtures.nonOptimizedM4AData()
        let transport = ScriptedHTTPByteTransport()
        let sink = StreamingTestSampleBufferSink()
        let custom = makeEngine(sink: sink, transport: transport, targetBufferDepthSeconds: 10.0)
        let standard = StubStreamingStandardEngine()
        let coordinator = DualEngineCoordinator(
            standardEngine: standard,
            makeCustomEngine: { custom },
            customEngineAvailability: { _ in .supported }
        )
        defer { coordinator.unload() }

        let streamURL = URL(string: "https://cdn.example.com/private/moov-no-range.m4a")!
        transport.onStart = { task in
            task.sendResponse(HTTPByteResponse(
                statusCode: 200,
                finalURL: streamURL,
                contentLength: Int64(m4aData.count),
                acceptsRanges: false,
                contentType: "audio/mp4"
            ))
            task.sendData(m4aData.subdata(in: 0..<(36 * 1024)))
        }

        var fallbackLogs: [LogDetails] = []
        var failures = 0
        coordinator.onFallbackLogged = { details, _ in fallbackLogs.append(details) }
        coordinator.callbacks.onFailed = { _, _, _ in failures += 1 }

        _ = coordinator.setAudioEffects(PlaybackEngineEffects(voiceBoost: false, smartSpeed: true))
        _ = coordinator.load(source: PlaybackEngineSource(url: streamURL, isCopy: false), at: 0)
        coordinator.play(atRate: 1.0)

        try await waitUntil { coordinator.activeKind == .standard }
        XCTAssertEqual(failures, 0)
        XCTAssertEqual(fallbackLogs.count, 1)
        XCTAssertTrue(fallbackLogs[0].text.contains("reason=non-optimized-container"))
        XCTAssertFalse(fallbackLogs[0].text.contains("private"))
        XCTAssertEqual(standard.loadedSources.count, 1)
    }

    // MARK: - 7. HLS & unparseable responses silent fallback

    func testHLSMIMEAndHTMLResponsesFallBackSilentlyToStandardEngine() async throws {
        // Case A: HLS MIME type on extensionless URL -> silent fallback with `reason=hls`.
        do {
            let transport = ScriptedHTTPByteTransport()
            let sink = StreamingTestSampleBufferSink()
            let custom = makeEngine(sink: sink, transport: transport)
            let standard = StubStreamingStandardEngine()
            let coordinator = DualEngineCoordinator(
                standardEngine: standard,
                makeCustomEngine: { custom },
                customEngineAvailability: { source in
                    if !source.isCopy && PlaybackEngineSupport.isHLSURL(source.url) {
                        return .unsupported(.hlsStream)
                    }
                    return .supported
                }
            )
            defer { coordinator.unload() }

            let streamURL = URL(string: "https://cdn.example.com/live/feed-999")!
            transport.onStart = { task in
                task.sendResponse(HTTPByteResponse(
                    statusCode: 200,
                    finalURL: streamURL,
                    contentType: "application/vnd.apple.mpegurl"
                ))
            }

            var fallbackLogs: [LogDetails] = []
            var failures = 0
            coordinator.onFallbackLogged = { details, _ in fallbackLogs.append(details) }
            coordinator.callbacks.onFailed = { _, _, _ in failures += 1 }

            _ = coordinator.setAudioEffects(PlaybackEngineEffects(voiceBoost: true, smartSpeed: true))
            _ = coordinator.load(source: PlaybackEngineSource(url: streamURL, isCopy: false), at: 0)

            try await waitUntil { coordinator.activeKind == .standard }
            XCTAssertEqual(failures, 0)
            XCTAssertEqual(fallbackLogs.count, 1)
            XCTAssertTrue(fallbackLogs[0].text.contains("reason=hls"))
            XCTAssertFalse(fallbackLogs[0].text.contains("feed-999"))
        }

        // Case B: Unparseable HTML response -> silent fallback with `reason=unsupported-format`.
        do {
            let transport = ScriptedHTTPByteTransport()
            let sink = StreamingTestSampleBufferSink()
            let custom = makeEngine(sink: sink, transport: transport)
            let standard = StubStreamingStandardEngine()
            let coordinator = DualEngineCoordinator(
                standardEngine: standard,
                makeCustomEngine: { custom },
                customEngineAvailability: { _ in .supported }
            )
            defer { coordinator.unload() }

            let streamURL = URL(string: "https://cdn.example.com/broken.mp3")!
            transport.onStart = { task in
                task.sendResponse(HTTPByteResponse(
                    statusCode: 200,
                    finalURL: streamURL,
                    contentType: "text/html"
                ))
            }

            var fallbackLogs: [LogDetails] = []
            coordinator.onFallbackLogged = { details, _ in fallbackLogs.append(details) }

            _ = coordinator.setAudioEffects(PlaybackEngineEffects(voiceBoost: false, smartSpeed: true))
            _ = coordinator.load(source: PlaybackEngineSource(url: streamURL, isCopy: false), at: 0)

            try await waitUntil { coordinator.activeKind == .standard }
            XCTAssertEqual(fallbackLogs.count, 1)
            XCTAssertTrue(fallbackLogs[0].text.contains("reason=unsupported-format"))
        }
    }

    // MARK: - 8. HTTPS redirect handling

    func testHTTPSRedirectUsesFinalURLForSubsequentRangeSeek() async throws {
        let mp3Data = try SyntheticAudioFixtures.cbr96kMP3Data()
        let transport = ScriptedHTTPByteTransport()
        let sink = StreamingTestSampleBufferSink()
        let engine = makeEngine(sink: sink, transport: transport, targetBufferDepthSeconds: 10.0)
        defer { engine.unload() }

        let initialURL = URL(string: "https://feeds.example.com/redirect/ep.mp3")!
        let finalCDNURL = URL(string: "https://media-cdn.example.com/actual/ep.mp3")!
        let initialSliceSize = 36 * 1024

        transport.onStart = { task in
            if let byteRange = task.request.byteRange {
                let start = Int(byteRange.start)
                let slice = mp3Data.subdata(in: start..<mp3Data.count)
                task.sendResponse(HTTPByteResponse(
                    statusCode: 206,
                    finalURL: finalCDNURL,
                    contentLength: Int64(slice.count),
                    contentRange: HTTPContentRange(start: Int64(start), end: Int64(mp3Data.count - 1), totalLength: Int64(mp3Data.count)),
                    acceptsRanges: true,
                    contentType: "audio/mpeg"
                ))
                task.sendData(slice)
                task.finish()
            } else {
                task.sendResponse(HTTPByteResponse(
                    statusCode: 200,
                    finalURL: finalCDNURL,
                    contentLength: Int64(mp3Data.count),
                    acceptsRanges: true,
                    contentType: "audio/mpeg"
                ))
                task.sendData(mp3Data.subdata(in: 0..<initialSliceSize))
            }
        }

        var ready = false
        engine.callbacks.onReady = { _, _, _ in ready = true }
        engine.setBaseSpeed(1.0)
        engine.setAudioEffects(PlaybackEngineEffects(voiceBoost: false, smartSpeed: true))
        engine.load(source: PlaybackEngineSource(url: initialURL, isCopy: false), at: 0, generation: 1)
        engine.play(atRate: 1.0)

        try await waitUntil { ready && engine.transportStatus == .playing }

        var seekDone = false
        engine.seek(to: 4.6) { ok in seekDone = ok }
        try await waitUntil { seekDone && transport.requests.count == 2 && sink.latestBoundaryTime != nil }

        XCTAssertEqual(transport.requests[0].url, initialURL)
        XCTAssertEqual(transport.requests[1].url, finalCDNURL)
    }

    // MARK: - 9. Mid-stream stall / underrun recovery and network error propagation

    func testMidStreamStallTriggersWaitingAndRecoversWhenBytesResume() async throws {
        let mp3Data = try SyntheticAudioFixtures.cbr96kMP3Data()
        let transport = ScriptedHTTPByteTransport()
        let sink = StreamingTestSampleBufferSink()
        let engine = makeEngine(sink: sink, transport: transport, targetBufferDepthSeconds: 10.0)
        defer { engine.unload() }

        let streamURL = URL(string: "https://cdn.example.com/episodes/stall-test.mp3")!
        let initialSliceSize = 36 * 1024

        var ready = false
        var stalledCount = 0
        var ended = false
        engine.callbacks.onReady = { _, _, _ in ready = true }
        engine.callbacks.onStalled = { _, _ in stalledCount += 1 }
        engine.callbacks.onEnded = { _, _ in ended = true }

        engine.setBaseSpeed(1.0)
        engine.setAudioEffects(PlaybackEngineEffects(voiceBoost: false, smartSpeed: true))
        engine.load(source: PlaybackEngineSource(url: streamURL, isCopy: false), at: 0, generation: 1)
        engine.play(atRate: 1.0)

        try await waitUntil { transport.tasks.count == 1 }
        let seqTask = transport.tasks[0]
        transport.dispatch {
            seqTask.sendResponse(HTTPByteResponse(
                statusCode: 200,
                finalURL: streamURL,
                contentLength: Int64(mp3Data.count),
                acceptsRanges: true,
                contentType: "audio/mpeg"
            ))
            seqTask.sendData(mp3Data.subdata(in: 0..<initialSliceSize))
        }

        try await waitUntil { ready && engine.transportStatus == .playing && sink.totalEnqueuedFrames > 0 }

        // Advance render clock to the end of the currently enqueued audio while network stays stalled ->
        // triggers buffer underrun, `.waiting` (`isOutOfAudio == true`), and `onStalled`!
        let enqueuedSeconds = Double(sink.totalEnqueuedFrames) / 44_100.0
        sink.advanceClock(to: enqueuedSeconds)

        try await waitUntil { engine.transportStatus == .waiting && engine.isOutOfAudio && stalledCount >= 1 }
        XCTAssertEqual(sink.rate, 0)

        // Network resumes delivering the rest of the episode -> recovers to `.playing` and reaches EOF!
        transport.dispatch {
            seqTask.sendData(mp3Data.subdata(in: initialSliceSize..<mp3Data.count))
            seqTask.finish()
        }

        try await waitUntil { engine.transportStatus == .playing && sink.latestBoundaryTime != nil }
        let boundary = try XCTUnwrap(sink.latestBoundaryTime)
        sink.advanceClock(to: boundary.seconds + 0.05)
        try await waitUntil { ended }
    }

    func testMidStreamNetworkErrorPropagatesSanitizedFailure() async throws {
        let mp3Data = try SyntheticAudioFixtures.cbr96kMP3Data()
        let transport = ScriptedHTTPByteTransport()
        let sink = StreamingTestSampleBufferSink()
        let engine = makeEngine(sink: sink, transport: transport, targetBufferDepthSeconds: 10.0)
        defer { engine.unload() }

        let streamURL = URL(string: "https://cdn.example.com/private-feed/drop.mp3")!
        var networkFailures: [Failure] = []
        var engineFailedError: Error?
        engine.callbacks.onNetworkError = { _, failure, _ in networkFailures.append(failure) }
        engine.callbacks.onFailed = { _, error, _ in engineFailedError = error }

        engine.setBaseSpeed(1.0)
        engine.setAudioEffects(PlaybackEngineEffects(voiceBoost: false, smartSpeed: true))
        engine.load(source: PlaybackEngineSource(url: streamURL, isCopy: false), at: 0, generation: 1)
        engine.play(atRate: 1.0)

        try await waitUntil { transport.tasks.count == 1 }
        let seqTask = transport.tasks[0]
        transport.dispatch {
            seqTask.sendResponse(HTTPByteResponse(
                statusCode: 200,
                finalURL: streamURL,
                contentLength: Int64(mp3Data.count),
                acceptsRanges: true,
                contentType: "audio/mpeg"
            ))
            seqTask.sendData(mp3Data.subdata(in: 0..<(36 * 1024)))
            seqTask.finish(error: URLError(.networkConnectionLost))
        }

        try await waitUntil { !networkFailures.isEmpty && engineFailedError != nil }
        XCTAssertTrue(networkFailures[0].isNetwork)
        XCTAssertFalse(networkFailures[0].summary.contains("private-feed"))
        XCTAssertTrue(Failure(engineFailedError).isNetwork)
        XCTAssertTrue(engine.hasFailedLoad)
    }

    // MARK: - 10. Cache cleanup across episode switch, Preview stop, and stream-to-download swap

    // Both MP3s are 18 s and the same byte count. A delayed transfer is scoped to
    // its original Library even while another Listener has the same episode.
    func testPilotLateDownloadRejectsTheOtherTakeAndPreservesOrdinaryPlayback() async throws {
        let libraries = DownloadLibraries(in: tempCacheDir)
        let grant = try pilotGrant("spots")
        let wanted = pilotEpisode("shared")
        try libraries.bind("pilot")
        let request = try XCTUnwrap(libraries.request(wanted))
        let transfer = try XCTUnwrap(libraries.startPodcast(request, grant: grant)).transfer
        try libraries.bind("ordinary")
        let ordinary = try XCTUnwrap(libraries.active)
        let fallback = try XCTUnwrap(libraries.request(wanted))
        let download = try XCTUnwrap(libraries.startPodcast(fallback, grant: nil))
        XCTAssertEqual(download.address, wanted.address)
        let review = try pilotData("review.mp3")
        XCTAssertEqual(Int64(review.count), grant.manifest.size)
        XCTAssertEqual(try finishPilot(download.transfer.task, in: ordinary, data: review),
                       .stored(bytes: grant.manifest.size))
        let late = try XCTUnwrap(libraries.forReport(transfer))
        XCTAssertEqual(try finishPilot(transfer.task, in: late, data: review), .failed(.unavailable))
        XCTAssertNil(late.localCopy(of: wanted.episode))
        let copy = try XCTUnwrap(ordinary.localCopy(of: wanted.episode))
        XCTAssertNil(copy.manifest)
        XCTAssertEqual(try Data(contentsOf: copy.url), review)
    }

    // AppTests runs from this checkout on macOS. No test assets enter the signed app.
    private func pilotData(_ name: String) throws -> Data {
        // The test runner can be a different Mac from the compiler.
        let bundle = Bundle(for: StreamingSmartSpeedPipelineTests.self)
        return try Data(contentsOf: XCTUnwrap(bundle.url(forResource: name, withExtension: nil, subdirectory: "pilot")))
    }

    private func pilotGrant(_ id: String) throws -> PreparedGrant {
        let manifest = try JSONDecoder().decode(PreparedManifest.self, from: pilotData(id + ".json"))
        let grant = PreparedGrant(manifest: manifest, url: URL(string: "https://media.invalid/\(id).mp3")!,
                                  expiresAt: Date().timeIntervalSince1970 + 300)
        XCTAssertTrue(grant.usable)
        return grant
    }

    private func pilotEpisode(_ id: String) -> Download.Wanted {
        Download.Wanted(episode: id, details: Data("{}".utf8),
                        address: URL(string: "https://publisher.invalid/\(id).mp3")!, artwork: nil)
    }

    private func finishPilot(_ task: DownloadTask, in store: DownloadStore, data: Data) throws -> DownloadStore.Outcome {
        let file = tempCacheDir.appending(path: UUID().uuidString)
        try data.write(to: file)
        return store.finished(task, file: file, answer: DownloadAnswer(status: 200, type: "audio/mpeg",
                              address: nil, total: Int64(data.count)))
    }

    func testPilotSpeechOnPreparedStreamAndRestoredDownload() async throws {
        for id in ["spots", "review", "spots-edited"] {
            let grant = try pilotGrant(id)
            let bytes = try pilotData(id + ".mp3")
            let stream = fixtureStream(grant, bytes: bytes)
            let prefix = try await stream.read(0..<65536)
            let suffix = try await stream.read(65536..<grant.manifest.size)
            let restored = try restorePilot(id, grant: grant, bytes: prefix + suffix)
            XCTAssertEqual(restored.manifest, grant.manifest)
            XCTAssertEqual(try Data(contentsOf: restored.url), bytes)
            try await verifySpeech(id, source: PlaybackEngineSource(prepared: stream))
            try await verifySpeech(id, source: PlaybackEngineSource(url: restored.url, isCopy: true, manifest: restored.manifest))
        }
    }

    private func restorePilot(_ id: String, grant: PreparedGrant, bytes: Data) throws -> DownloadCopy {
        let libraries = DownloadLibraries(in: tempCacheDir)
        try libraries.bind("pilot")
        let request = try XCTUnwrap(libraries.request(pilotEpisode(id)))
        let started = try XCTUnwrap(libraries.startPodcast(request, grant: grant))
        XCTAssertEqual(started.address, grant.url)
        let transfer = try XCTUnwrap(libraries.transfer(started.transfer.description))
        try libraries.bind("ordinary")
        let late = try XCTUnwrap(libraries.forReport(transfer))
        XCTAssertEqual(try finishPilot(transfer.task, in: late, data: bytes), .stored(bytes: grant.manifest.size))
        XCTAssertNil(libraries.active?.localCopy(of: id))

        // Cold restore with no access service or media URL.
        let offline = DownloadLibraries(in: tempCacheDir)
        try offline.bind("pilot")
        let store = try XCTUnwrap(offline.active)
        _ = try store.check()
        return try XCTUnwrap(store.localCopy(of: id))
    }

    private func verifySpeech(_ id: String, source: PlaybackEngineSource) async throws {
        if id == "spots-edited" {
            // The worker already removed all three ads. The file contains only
            // Alpha, Bravo and Charlie, each occupying three seconds.
            let manifest = try XCTUnwrap(source.manifest)
            XCTAssertEqual(manifest.version, 2)
            XCTAssertEqual(manifest.sourceTime(forEdited: 0), 2)
            XCTAssertEqual(manifest.sourceTime(forEdited: 3), 8)
            XCTAssertEqual(manifest.sourceTime(forEdited: 6), 15)
            XCTAssertEqual(manifest.sourceTime(forEdited: 9), 18)
            let pcm = try await pilotPCM(source, skipping: false, seconds: 9)
            let enabled = try await pilotPCM(source, skipping: true, seconds: 9)
            XCTAssertTrue(enabled == pcm, "The native player must never repeat the worker's cuts")
            for second in [0, 3, 6] {
                let speech = pcm.dropFirst(second * 44_100).prefix(3 * 44_100)
                XCTAssertTrue(speech.contains { abs($0) > 0.05 })
            }
            return
        }
        let raw = try await pilotPCM(source, skipping: false, seconds: 18)
        let output = try await pilotPCM(source, skipping: true, seconds: id == "spots" ? 9 : 18)
        let hz = 44_100
        guard raw.count > 17 * hz else { return XCTFail("Incomplete reference recording") }
        if id == "review" {
            XCTAssertTrue(output == raw, "A no-ad review must survive intact")
            return
        }
        // Independent authoring times in generate.py, never computed from the manifest.
        // Compare every sample on the worker’s gapless timeline, including both sides of each cut.
        let alpha = raw[(2 * hz)..<(5 * hz)]
        let bravo = raw[(8 * hz)..<(11 * hz)]
        let charlie = raw[(15 * hz)...]
        for speech in [alpha, bravo, charlie] {
            XCTAssertTrue(speech.contains { abs($0) > 0.05 })
        }
        let expected = Array(alpha) + Array(bravo) + Array(charlie)
        XCTAssertTrue(output == expected, "Lost or repeated speech, leaked commercial or shifted boundary")
    }

    private func pilotPCM(_ source: PlaybackEngineSource, skipping: Bool, seconds: Double) async throws -> [Float] {
        let sink = StreamingTestSampleBufferSink()
        let engine = SampleBufferPlaybackEngine(sink: sink, targetBufferDepthSeconds: 24)
        defer { engine.unload() }
        var cuts = [PreparedManifest.Interval]()
        var ended = false
        engine.callbacks.onFallbackToStandard = { _, _, _ in XCTFail("Unexpected decoder fallback") }
        engine.callbacks.onStalled = { _, _ in XCTFail("Unexpected stall with all bytes available") }
        engine.callbacks.onAdSkipped = { _, interval in cuts.append(interval) }
        engine.callbacks.onEnded = { _, _ in ended = true }
        engine.setAudioEffects(.init(automaticAdSkipping: skipping))
        engine.load(source: source, at: 0, generation: 1)
        try await waitUntil { engine.isReady && (sink.latestBoundaryTime?.seconds ?? 0) > seconds - 0.2 }
        let pcm = try XCTUnwrap(sink.snapshotEnqueuedChannels().first)
        XCTAssertEqual(Double(pcm.count) / 44_100, seconds, accuracy: 0.2)
        XCTAssertTrue(cuts.isEmpty)
        engine.play(atRate: 1)
        try await waitUntil { sink.rate == 1 }
        sink.advanceClock(to: seconds + 0.25)
        try await waitUntil { ended }
        let manifest = try XCTUnwrap(source.manifest)
        XCTAssertEqual(cuts, skipping ? manifest.intervals : [])
        return pcm
    }

    private func vbrManifest(_ bytes: Data, seconds: Double = 6) -> PreparedManifest {
        PreparedManifest(version: 1, recordingId: "vbr", digest: String(repeating: "a", count: 64),
            objectVersion: "original", size: Int64(bytes.count), format: "MP3", durationSeconds: seconds,
            analysisVersion: "fixture", intervals: [.init(start: 5, end: seconds)])
    }

    func testOnlyConfirmedPacketPositionsCanPrepareCuts() throws {
        func seek(_ reported: Int64?, estimated: Bool = false, bitRate: UInt32 = 8000) throws -> StreamPacketSeek {
            try XCTUnwrap(StreamPacketSeek(reported: reported, estimated: estimated, packetSeconds: 1.25,
                                           bitRate: bitRate, dataOffset: 45, total: 4045, duration: 2))
        }
        let confirmed = try seek(123)
        XCTAssertTrue(confirmed.exact)
        XCTAssertEqual(confirmed.offset, 168)
        let estimated = try seek(123, estimated: true)
        XCTAssertFalse(estimated.exact)
        XCTAssertEqual(estimated.offset, 168)
        let byRate = try seek(nil)
        XCTAssertFalse(byRate.exact)
        XCTAssertEqual(byRate.offset, 1295)
        let byLength = try seek(nil, bitRate: 0)
        XCTAssertFalse(byLength.exact)
        XCTAssertEqual(byLength.offset, 2545)
    }

    func testRewindingToTheAudioOriginRestoresCutsAfterAnEstimatedResume() throws {
        func position(_ seconds: Double, reported: Int64?) throws -> StreamPacketSeek {
            try XCTUnwrap(StreamPacketSeek(reported: reported, estimated: true, packetSeconds: seconds,
                                           bitRate: 128_000, dataOffset: 633, total: nil, duration: 4643.004))
        }
        XCTAssertFalse(try position(60.9, reported: 974_358).exact)
        XCTAssertFalse(try position(60.9, reported: 0).exact)
        XCTAssertFalse(try position(0, reported: 418).exact)
        let rewind = try position(0, reported: 0)
        XCTAssertEqual(rewind.offset, 633)
        XCTAssertTrue(rewind.exact)
        XCTAssertTrue(try position(0, reported: nil).exact)
    }

    func testPreparedMP3ResumePastFirstParserChunkAndRewindKeepSpeechAndCuts() async throws {
        let recordings = [
            ("vbr", try SyntheticAudioFixtures.vbrMP3Data(), 6.0),
            ("cbr96k", try SyntheticAudioFixtures.cbr96kMP3Data(), 96_549.0 / 16_000)
        ]
        for (id, bytes, duration) in recordings {
            let manifest = PreparedManifest(version: 1, recordingId: id, digest: String(repeating: "a", count: 64),
                objectVersion: "original", size: Int64(bytes.count), format: "MP3", durationSeconds: duration,
                analysisVersion: "fixture", intervals: [.init(start: 3.5, end: 4.5), .init(start: 5, end: 5.5)])
            let grant = PreparedGrant(manifest: manifest, url: URL(string: "https://media.invalid/audio.mp3")!,
                                      expiresAt: Date().timeIntervalSince1970 + 300)
            let source = PlaybackEngineSource(prepared: fixtureStream(grant, bytes: bytes))
            let raw = try await pilotPCM(source, skipping: false, seconds: duration)
            guard raw.count > 242_550 else { return XCTFail("Incomplete MP3") }
            let resumed = Array(raw[198_450..<220_500]) + Array(raw[242_550...])
            let expected = Array(raw[..<154_350]) + resumed
            let sink = StreamingTestSampleBufferSink()
            let engine = SampleBufferPlaybackEngine(sink: sink, targetBufferDepthSeconds: 10)
            defer { engine.unload() }
            var skips = [PreparedManifest.Interval]()
            var plans = [String]()
            engine.callbacks.onLog = { what, _, details in
                if "\(what)" == "ad playback" { plans.append(details.text) }
            }
            engine.callbacks.onAdSkipped = { _, interval in skips.append(interval) }
            engine.callbacks.onFallbackToStandard = { _, _, _ in XCTFail("Unexpected rewind fallback") }
            engine.setAudioEffects(.init(automaticAdSkipping: true))
            // ffprobe places the first packet after 4 s at 17,521 and 48,319 bytes respectively.
            engine.load(source: source, at: 4, generation: 1)
            try await waitUntil { engine.isReady && (sink.latestBoundaryTime?.seconds ?? 0) > 0.9 && !plans.isEmpty }
            XCTAssertEqual(plans, [" from=stream at=4.0 intervals=2 enabled=true exact=true reader=true manual=false"])
            XCTAssertTrue(sink.snapshotEnqueuedChannels().first == resumed, id)
            engine.play(atRate: 1)
            try await waitUntil { sink.rate == 1 && skips.count == 1 }
            XCTAssertEqual(skips, [.init(start: 4, end: 4.5)])
            engine.pause()
            try await waitUntil { sink.rate == 0 }
            skips.removeAll()
            engine.setAudioEffects(.init(automaticAdSkipping: true, manualPosition: 0))
            var finished = false
            engine.seek(to: 0) { finished = $0 }
            try await waitUntil { finished && (sink.latestBoundaryTime?.seconds ?? 0) > 4 && plans.count == 2 }
            XCTAssertEqual(plans.last, " from=stream at=0.0 intervals=2 enabled=true exact=true reader=true manual=false")
            XCTAssertTrue(sink.snapshotEnqueuedChannels().first == expected, id)
            XCTAssertTrue(skips.isEmpty)
            engine.play(atRate: 1)
            try await waitUntil { sink.rate == 1 }
            sink.advanceClock(to: 4)
            try await waitUntil { skips.count == 2 }
            XCTAssertEqual(skips, manifest.intervals, id)
        }
    }

    private func longPreparedMP3(
        repeats: Int = 12, version: String = "fixture", intervals: [PreparedManifest.Interval] = [.init(start: 50.5, end: 65)]
    ) throws -> (Data, PreparedManifest) {
        // Repeat the 231 MPEG packets without repeating the 45-byte ID3 prefix.
        let fixture = try SyntheticAudioFixtures.cbr96kMP3Data()
        var bytes = fixture
        for _ in 1..<repeats { bytes.append(fixture.dropFirst(45)) }
        let manifest = PreparedManifest(version: 1, recordingId: "long", digest: String(repeating: "a", count: 64),
            objectVersion: "original", size: Int64(bytes.count), format: "MP3",
            durationSeconds: Double(repeats) * 266_112 / 44_100, analysisVersion: version,
            intervals: intervals)
        return (bytes, manifest)
    }

    func testPreparedMP3ResumeExtendsTheExactWindowOnlyWhileACutIsStillPossible() throws {
        let (_, earlier) = try longPreparedMP3(repeats: 26)
        let (_, later) = try longPreparedMP3(repeats: 26, intervals: [.init(start: 95, end: 110)])
        let (_, beyond) = try longPreparedMP3(repeats: 26, intervals: [.init(start: 115, end: 130)])
        XCTAssertTrue(PreparedMP3Start.supports(90, manifest: earlier))
        XCTAssertFalse(PreparedMP3Start.supports(Double(90).nextUp, manifest: earlier))
        XCTAssertTrue(PreparedMP3Start.supports(91, manifest: later))
        XCTAssertTrue(PreparedMP3Start.supports(Double(110).nextDown, manifest: later))
        XCTAssertFalse(PreparedMP3Start.supports(110, manifest: later))
        XCTAssertTrue(PreparedMP3Start.supports(120, manifest: beyond))
        XCTAssertFalse(PreparedMP3Start.supports(Double(120).nextUp, manifest: beyond))
    }

    func testPacketIndexRequiresTheRightTimelineAndOrderedInBoundsOffsets() throws {
        let (_, manifest) = try longPreparedMP3(repeats: 26)
        let offsets = (0..<94).map { Int64(45 + 20_000 * $0) }
        func index(_ values: [Int64], tagged: Bool = false, packets: Int64 = 6006) -> PreparedMP3Index {
            PreparedMP3Index(rate: 44100, tagged: tagged, packets: packets, offsets: values)
        }
        let plain = index(offsets)
        XCTAssertTrue(plain.valid(for: manifest))
        XCTAssertFalse(index(Array(offsets.dropLast())).valid(for: manifest))
        XCTAssertFalse(index(Array(offsets.reversed())).valid(for: manifest))
        XCTAssertFalse(index(Array(offsets.dropLast()) + [manifest.size]).valid(for: manifest))
        XCTAssertFalse(index(offsets, packets: 6005).valid(for: manifest))
        XCTAssertNil(plain.anchor(target: 44_099, rate: 44100, tagFrames: nil))
        XCTAssertEqual(plain.anchor(target: 44_100, rate: 44100, tagFrames: nil)?.frame, 0)
        XCTAssertNil(plain.anchor(target: 44_100, rate: 44100, tagFrames: 0))
        let tagged = index(offsets, tagged: true)
        XCTAssertNil(tagged.anchor(target: 100_000, rate: 44100, tagFrames: nil))
        XCTAssertNil(tagged.anchor(target: 100_000, rate: 48000, tagFrames: 0))
        for tag: Int64 in [0, 1152] {
            let last = try XCTUnwrap(tagged.anchor(target: 6006 * 1152 - 1 + tag, rate: 44100, tagFrames: tag))
            XCTAssertEqual(last.offset, offsets[93])
            XCTAssertEqual(last.frame, 93 * 64 * 1152 + tag)
        }
    }

    func testDeepPreparedResumeAndScrubUseIndexedPacketsAndRenderTheOriginalSpeech() throws {
        let (bytes, manifest) = try longPreparedMP3(repeats: 26, version: "astra-6.3-v6", intervals: [
            .init(start: 134, end: 137), .init(start: 137.8, end: 141), .init(start: 142.1, end: 145)
        ])
        let url = URL(string: "https://fixture.invalid/deep.mp3")!
        var offsets = [Int64]()
        var byte = 45
        for packet in 0..<(26 * 231) {
            if packet % 64 == 0 { offsets.append(Int64(byte)) }
            byte += 313 + Int((bytes[byte + 2] >> 1) & 1)
        }
        XCTAssertEqual(byte, bytes.count)
        let index = PreparedMP3Index(rate: 44_100, tagged: false, packets: 26 * 231, offsets: offsets)
        func opened(_ seconds: Double, recording: PreparedManifest) throws -> StreamingPCMSource {
            let transport = ScriptedHTTPByteTransport()
            let source = StreamingPCMSource(url: url, transport: transport, manifest: recording,
                                            mp3Index: index, cacheDirectory: tempCacheDir)
            guard case .pending = source.open(at: seconds) else { throw URLError(.cannotDecodeRawData) }
            let task = try XCTUnwrap(transport.tasks.first)
            task.sendResponse(.init(statusCode: 200, finalURL: url, contentLength: Int64(bytes.count),
                                    acceptsRanges: true, contentType: "audio/mpeg"))
            task.sendData(bytes)
            guard case .ready(_, _, let actual) = source.pollOpen(requestedStartSeconds: seconds) else {
                throw URLError(.cannotDecodeContentData)
            }
            XCTAssertEqual(actual, seconds, accuracy: 1 / 44_100)
            return source
        }

        let reference = try opened(0, recording: manifest)
        defer { reference.close() }
        var original = [Float]()
        while original.count < 147 * 44_100 {
            guard case .frames(let chunk) = reference.read(maxFrames: 4096) else { return XCTFail("Short reference") }
            original += chunk.channels[0]
        }
        // The same file can be the result of a longer episode's edit. Offsets
        // must then refer to this file, with no automatic cuts in its decoder.
        let edited = PreparedManifest(version: 2, recordingId: "edited", digest: manifest.digest,
            objectVersion: "rendered", size: manifest.size, format: "MP3", durationSeconds: manifest.durationSeconds,
            analysisVersion: "fixture", intervals: [], timeline: .init(sourceDurationSeconds: manifest.durationSeconds + 20,
                removed: [.init(start: 15, end: 35)]))
        XCTAssertTrue(index.valid(for: edited))
        XCTAssertTrue(PreparedMP3Start.supports(89, manifest: edited))
        let rendered = try opened(edited.editedTime(forSource: 160), recording: edited)
        defer { rendered.close() }
        XCTAssertTrue(rendered.exactPosition)
        for second in [140, 129] {
            if second != 140 {
                guard case .ready = rendered.seek(to: Double(second)) else { return XCTFail("Missing edited seek") }
            }
            guard case .frames(let audio) = rendered.read(maxFrames: 4096) else { return XCTFail("Missing edited audio") }
            let start = second * 44_100
            XCTAssertTrue(rendered.exactPosition)
            XCTAssertFalse(audio.channels[0].isEmpty)
            XCTAssertTrue(original[start...].starts(with: audio.channels[0]))
        }
        let source = try opened(140, recording: manifest)
        defer { source.close() }
        XCTAssertTrue(source.canPrepareAdBreak)
        let resume = AdBreakReader(manifest: manifest, format: try XCTUnwrap(source.format), baseSpeed: 1.15,
                                   smartSpeed: true, manualPosition: nil, startingAt: 140)
        var resumed: PreparedManifest.Interval?
        for _ in 0..<100 {
            resumed = resume.read(canPrepare: true) { source.read(maxFrames: 4096) }.skipped
            if resumed != nil { break }
        }
        XCTAssertEqual(resumed, .init(start: 140, end: 145))
        for seconds in [146.0, 137.0, 129.0] {
            guard case .ready(let actual) = source.seek(to: seconds) else { return XCTFail("Missing cached seek") }
            XCTAssertEqual(actual, seconds, accuracy: 1 / 44_100)
            XCTAssertTrue(source.canPrepareAdBreak)
        }
        let reader = AdBreakReader(manifest: manifest, format: try XCTUnwrap(source.format), baseSpeed: 1.15,
                                   smartSpeed: true, manualPosition: 129, startingAt: 129)
        var output = [Float]()
        var cuts = [PreparedManifest.Interval]()
        for _ in 0..<400 {
            let step = reader.read(canPrepare: true) { source.read(maxFrames: 4096) }
            if let skipped = step.skipped { cuts.append(skipped) }
            if case .frames(let chunk)? = step.output { output += chunk.channels[0] }
            if output.count >= 6 * 44_100 { break }
        }
        XCTAssertEqual(cuts, [.init(start: 134, end: 145)])
        let expected = Array(original[(129 * 44_100)..<(134 * 44_100)]) + Array(original[(145 * 44_100)..<(146 * 44_100)])
        XCTAssertTrue(output.prefix(expected.count).elementsEqual(expected))

        // Cold start with only the header cached. A scrub wins even if the
        // original deep range replies after cancellation.
        let transport = ScriptedHTTPByteTransport()
        let cold = StreamingPCMSource(url: url, transport: transport, manifest: manifest,
                                      mp3Index: index, cacheDirectory: tempCacheDir)
        defer { cold.close() }
        guard case .pending = cold.open(at: 146) else { return XCTFail("Missing cold open") }
        let total = Int64(bytes.count)
        let prefix = try XCTUnwrap(transport.tasks.first)
        prefix.sendResponse(.init(statusCode: 200, finalURL: url, contentLength: total,
                                  acceptsRanges: true, contentType: "audio/mpeg"))
        prefix.sendData(Data(bytes.prefix(64 * 1024)))
        guard case .ready(_, _, let actual) = cold.pollOpen(requestedStartSeconds: 146) else {
            return XCTFail("Did not start an indexed range")
        }
        XCTAssertEqual(actual, 146)
        let stale = try XCTUnwrap(transport.tasks.last)
        XCTAssertEqual(stale.request.byteRange, .init(start: offsets[86]))
        guard case .pending(let pending) = cold.seek(to: 129) else { return XCTFail("Expected new range") }
        XCTAssertEqual(pending, 129)
        let current = try XCTUnwrap(transport.tasks.last)
        XCTAssertEqual(current.request.byteRange, .init(start: offsets[76]))
        XCTAssertTrue(stale.isCancelled)
        func response(_ start: Int64) -> HTTPByteResponse {
            .init(statusCode: 206, finalURL: url, contentLength: total - start,
                  contentRange: .init(start: start, end: total - 1, totalLength: total), acceptsRanges: true)
        }
        stale.callbacks.onResponse(response(offsets[86]))
        stale.forceDeliverLateData(Data(repeating: 0, count: 16_384))
        stale.callbacks.onComplete(URLError(.timedOut))
        XCTAssertNil(cold.byteSource.terminalError)
        XCTAssertEqual(cold.byteSource.totalCachedBytes, 64 * 1024)
        current.sendResponse(response(offsets[76]))
        current.sendData(bytes.subdata(in: Int(offsets[76])..<bytes.count))
        current.finish()
        guard case .frames(let first) = cold.read(maxFrames: 4096) else { return XCTFail("Missing audio") }
        let frame = 129 * 44_100
        XCTAssertEqual(first.mediaStartFrame, Int64(frame))
        XCTAssertTrue(first.channels[0].elementsEqual(original[frame..<(frame + first.frameCount)]))
        XCTAssertTrue(cold.canPrepareAdBreak)
    }

    func testLatePreferenceEnablesCutsAtTheExactResumeInsideABreak() async throws {
        let (bytes, manifest) = try longPreparedMP3()
        let grant = PreparedGrant(manifest: manifest, url: URL(string: "https://media.invalid/long.mp3")!,
                                  expiresAt: Date().timeIntervalSince1970 + 300)
        let source = PlaybackEngineSource(prepared: fixtureStream(grant, bytes: bytes))
        let sink = StreamingTestSampleBufferSink()
        let engine = SampleBufferPlaybackEngine(sink: sink, targetBufferDepthSeconds: 20)
        defer { engine.unload() }
        var plans = [String]()
        var skips = [PreparedManifest.Interval]()
        engine.callbacks.onLog = { what, _, details in
            if "\(what)" == "ad playback" { plans.append(details.text) }
        }
        engine.callbacks.onAdSkipped = { _, interval in skips.append(interval) }
        engine.callbacks.onFallbackToStandard = { _, _, _ in XCTFail("Unexpected fallback") }
        engine.setAudioEffects(.init(automaticAdSkipping: false))
        engine.load(source: source, at: 60.9, generation: 1)
        try await waitUntil { engine.isReady && plans.count == 1 && (sink.latestBoundaryTime?.seconds ?? 0) > 11 }
        XCTAssertEqual(plans.first, " from=stream at=60.9 intervals=1 enabled=false exact=true reader=false manual=false")
        let uncut = try XCTUnwrap(sink.snapshotEnqueuedChannels().first)
        XCTAssertTrue(skips.isEmpty)
        engine.setAudioEffects(.init(automaticAdSkipping: true))
        try await waitUntil { plans.count == 2 && (sink.latestBoundaryTime?.seconds ?? 0) > 7 }
        XCTAssertEqual(plans.last, " from=stream at=60.9 intervals=1 enabled=true exact=true reader=true manual=false")
        // Keep precisely the original speech after the remaining 4.1 seconds of the ad.
        XCTAssertTrue(sink.snapshotEnqueuedChannels().first == Array(uncut.dropFirst(180_810)))
        engine.play(atRate: 1)
        try await waitUntil { skips.count == 1 }
        XCTAssertEqual(skips.first, .init(start: 60.9, end: 65))
    }

    func testPreparedOriginScanExtendsToTwoMinutesOnlyWithAnAdRemaining() throws {
        let (bytes, manifest) = try longPreparedMP3(repeats: 22)
        let (_, remaining) = try longPreparedMP3(repeats: 22, intervals: [.init(start: 121, end: 125)])
        let (_, empty) = try longPreparedMP3(repeats: 22, intervals: [])
        let cases: [(PreparedManifest?, Double, Bool)] = [
            (manifest, 90, true), (manifest, 90.1, false), (remaining, 120, true), (remaining, 120.1, false),
            (empty, 60.9, false), (nil, 60.9, false), (empty, 101.2, false), (nil, 101.2, false)
        ]
        for (recording, seconds, shouldWait) in cases {
            let transport = ScriptedHTTPByteTransport()
            let url = URL(string: "https://fixture.invalid/cutoff.mp3")!
            let source = StreamingPCMSource(url: url, transport: transport, manifest: recording, cacheDirectory: tempCacheDir)
            defer { source.close() }
            guard case .pending = source.open(at: seconds) else { return XCTFail("Expected a pending open") }
            let task = try XCTUnwrap(transport.tasks.first)
            task.sendResponse(HTTPByteResponse(statusCode: 200, finalURL: url, contentLength: Int64(bytes.count),
                                               acceptsRanges: true, contentType: "audio/mpeg"))
            task.sendData(Data(bytes.prefix(32 * 1024)))
            switch source.pollOpen(requestedStartSeconds: seconds) {
            case .pending: XCTAssertTrue(shouldWait)
            case .ready: XCTAssertFalse(shouldWait)
            default: XCTFail("Unexpected open failure at \(seconds)")
            }
        }
    }

    func testPreparedResumeAndRewindInsideTheSecondBreakKeepExactFramesAcrossChunks() throws {
        let (bytes, manifest) = try longPreparedMP3(repeats: 20, intervals: [
            .init(start: 50.5, end: 76.8), .init(start: 77.2, end: 102.4)
        ])
        XCTAssertTrue(manifest.valid)
        let transport = ScriptedHTTPByteTransport()
        let url = URL(string: "https://fixture.invalid/second-break.mp3")!
        let source = StreamingPCMSource(url: url, transport: transport, manifest: manifest, cacheDirectory: tempCacheDir)
        defer { source.close() }
        guard case .pending = source.open(at: 101.2) else { return XCTFail("Expected a pending open") }
        let task = try XCTUnwrap(transport.tasks.first)
        task.sendResponse(.init(statusCode: 200, finalURL: url, contentLength: Int64(bytes.count),
                                acceptsRanges: true, contentType: "audio/mpeg"))
        // The 96 kbps fixture reaches the second break's resume point in the fifth 256 KiB chunk.
        let block = 256 * 1024
        for index in 0..<4 {
            task.sendData(bytes.subdata(in: index * block..<(index + 1) * block))
            guard case .pending = source.pollOpen(requestedStartSeconds: 101.2) else {
                return XCTFail("Opening early would use a packet seek before the target arrived")
            }
        }
        task.sendData(bytes.subdata(in: 4 * block..<5 * block))
        guard case .ready(_, _, let actual) = source.pollOpen(requestedStartSeconds: 101.2),
              case .frames(let resumed) = source.read(maxFrames: 4096) else { return XCTFail("Missing resume") }
        XCTAssertEqual(actual, 101.2, accuracy: 1 / 44_100)
        XCTAssertEqual(resumed.mediaStartFrame, 4_462_920)
        XCTAssertTrue(source.canPrepareAdBreak)

        guard case .ready(let back) = source.seek(to: 86.2),
              case .frames(let rewound) = source.read(maxFrames: 4096) else { return XCTFail("Missing rewind") }
        XCTAssertEqual(back, 86.2, accuracy: 1 / 44_100)
        XCTAssertEqual(rewound.mediaStartFrame, 3_801_420)
        XCTAssertTrue(source.canPrepareAdBreak)
        XCTAssertEqual(transport.tasks.count, 1, "The rewind should use the cached prefix")
    }

    func testPreparedMP3CountsPacketsAcrossRangesToResumeAtSixtySeconds() throws {
        let (bytes, manifest) = try longPreparedMP3()
        let transport = ScriptedHTTPByteTransport()
        let url = URL(string: "https://fixture.invalid/long.mp3")!
        let source = StreamingPCMSource(url: url, transport: transport, manifest: manifest, cacheDirectory: tempCacheDir)
        defer { source.close() }
        guard case .pending = source.open(at: 60.9) else { return XCTFail("Expected a pending open") }
        let task = try XCTUnwrap(transport.tasks.first)
        task.sendResponse(HTTPByteResponse(statusCode: 200, finalURL: url, contentLength: Int64(bytes.count),
                                           acceptsRanges: true, contentType: "audio/mpeg"))
        let block = 256 * 1024
        for start in [0, block] {
            task.sendData(bytes.subdata(in: start..<(start + block)))
            guard case .pending = source.pollOpen(requestedStartSeconds: 60.9) else {
                return XCTFail("The prefix does not yet contain the resume point")
            }
        }
        task.sendData(bytes.subdata(in: 2 * block..<3 * block))
        guard case .ready(_, _, let actual) = source.pollOpen(requestedStartSeconds: 60.9),
              case .frames(let chunk) = source.read(maxFrames: 4096) else { return XCTFail("Missing resume") }
        XCTAssertEqual(actual, 60.9, accuracy: 1 / 44_100)
        XCTAssertEqual(chunk.mediaStartFrame, 2_685_690)
        XCTAssertTrue(source.canPrepareAdBreak)
        XCTAssertEqual(transport.tasks.count, 1)

        guard case .ready(let back) = source.seek(to: 45.9),
              case .frames(let rewound) = source.read(maxFrames: 4096) else { return XCTFail("Missing rewind") }
        XCTAssertEqual(back, 45.9, accuracy: 1 / 44_100)
        XCTAssertEqual(rewound.mediaStartFrame, 2_024_190)
        XCTAssertTrue(source.canPrepareAdBreak)
        XCTAssertEqual(transport.tasks.count, 1, "A 15-second rewind should reuse cached packets")

        // A queued decoder read can start another range after the main actor cancels.
        XCTAssertEqual(source.byteSource.prepareForRead(at: 800_000), .rangeRequested)
        source.cancelPendingSeekIO()
        XCTAssertEqual(source.byteSource.prepareForRead(at: 805_000), .rangeRequested)
        let stale = try XCTUnwrap(transport.tasks.last)
        let total = Int64(bytes.count)
        stale.sendResponse(.init(statusCode: 206, finalURL: url, contentLength: total - 805_000,
                                 contentRange: .init(start: 805_000, end: total - 1, totalLength: total),
                                 acceptsRanges: true))
        XCTAssertTrue(task.isCancelled, "The accepted range superseded the sequential transfer")
        XCTAssertFalse(stale.isCancelled)
        guard case .ready = source.seek(to: 0) else { return XCTFail("Missing restart") }
        XCTAssertTrue(stale.isCancelled)
        stale.callbacks.onComplete(URLError(.timedOut))
        XCTAssertNil(source.byteSource.terminalError)
        XCTAssertTrue(source.canPrepareAdBreak)
    }

    func testPreparedResumePropagatesPrefixFailureBeforePlayback() throws {
        let bytes = try SyntheticAudioFixtures.cbr96kMP3Data()
        let transport = ScriptedHTTPByteTransport()
        let url = URL(string: "https://fixture.invalid/interrupted.mp3")!
        let source = StreamingPCMSource(url: url, transport: transport, manifest: vbrManifest(bytes),
                                        cacheDirectory: tempCacheDir)
        defer { source.close() }
        guard case .pending = source.open(at: 5.2) else { return XCTFail("Expected a pending open") }
        let task = try XCTUnwrap(transport.tasks.first)
        task.sendResponse(HTTPByteResponse(statusCode: 200, finalURL: url, contentLength: Int64(bytes.count),
                                           acceptsRanges: true, contentType: "audio/mpeg"))
        task.sendData(Data(bytes.prefix(32 * 1024)))
        guard case .pending = source.pollOpen(requestedStartSeconds: 5.2) else { return XCTFail("Missing wait") }
        task.finish(error: URLError(.networkConnectionLost))
        guard case .failure(let error) = source.pollOpen(requestedStartSeconds: 5.2) else {
            return XCTFail("A failed prefix must not become a successful packet seek")
        }
        XCTAssertEqual((error as? URLError)?.code, .networkConnectionLost)
        XCTAssertFalse(source.isReady)
        XCTAssertEqual(transport.tasks.count, 1)
    }

    func testPreparedResumeDeadlineWakesAnOpenWithNoMoreData() async throws {
        let bytes = try SyntheticAudioFixtures.cbr96kMP3Data()
        let transport = ScriptedHTTPByteTransport()
        let url = URL(string: "https://fixture.invalid/slow.mp3")!
        let source = StreamingPCMSource(url: url, transport: transport, manifest: vbrManifest(bytes),
                                        cacheDirectory: tempCacheDir)
        defer { source.close() }
        guard case .pending = source.open(at: 5.2) else { return XCTFail("Expected a pending open") }
        let task = try XCTUnwrap(transport.tasks.first)
        task.sendResponse(HTTPByteResponse(statusCode: 200, finalURL: url, contentLength: Int64(bytes.count),
                                           acceptsRanges: true, contentType: "audio/mpeg"))
        task.sendData(Data(bytes.prefix(32 * 1024)))
        let woke = Atomic(false)
        source.onDataAvailable = { woke.store(true, ordering: .releasing) }
        let started = ContinuousClock.now
        guard case .pending = source.pollOpen(requestedStartSeconds: 5.2) else { return XCTFail("Missing wait") }
        try await waitUntil(timeout: 8) { woke.load(ordering: .acquiring) }
        XCTAssertGreaterThanOrEqual(started.duration(to: .now), .milliseconds(3750))
        source.onDataAvailable = nil
        guard case .ready = source.pollOpen(requestedStartSeconds: 5.2) else {
            return XCTFail("A stalled prefix must return to normal packet seeking")
        }
    }

    func testTaggedStreamOpensAndSeeksOnExactSpeechBeforeAClosingBreak() async throws {
        let bytes = try SyntheticAudioFixtures.vbrMP3Data()
        let manifest = vbrManifest(bytes)
        let grant = PreparedGrant(manifest: manifest, url: URL(string: "https://media.invalid/vbr.mp3")!,
                                  expiresAt: Date().timeIntervalSince1970 + 300)
        let source = PlaybackEngineSource(prepared: fixtureStream(grant, bytes: bytes))
        let raw = try await pilotPCM(source, skipping: false, seconds: 6)
        guard raw.count == 264_600 else { return XCTFail("Incomplete gapless recording") }
        let sink = StreamingTestSampleBufferSink()
        let engine = SampleBufferPlaybackEngine(sink: sink, targetBufferDepthSeconds: 10)
        defer { engine.unload() }
        var cuts = [PreparedManifest.Interval]()
        var ended = 0
        engine.callbacks.onAdSkipped = { _, interval in cuts.append(interval) }
        engine.callbacks.onEnded = { _, _ in ended += 1 }
        engine.callbacks.onFallbackToStandard = { _, _, _ in XCTFail("Unexpected seek fallback") }
        engine.setAudioEffects(.init(automaticAdSkipping: true))
        // The start is inside the first batch of compressed packets. The
        // second position is in buffered PCM. Neither needs a byte estimate.
        engine.load(source: source, at: 0.5, generation: 1)
        try await waitUntil { engine.isReady && sink.latestBoundaryTime != nil }
        XCTAssertTrue(sink.snapshotEnqueuedChannels().first == Array(raw[22_050..<220_500]))
        var finished = false
        engine.seek(to: 1.25) { finished = $0 }
        try await waitUntil { finished && sink.latestBoundaryTime != nil }
        XCTAssertTrue(sink.snapshotEnqueuedChannels().first == Array(raw[55_125..<220_500]))
        XCTAssertTrue(cuts.isEmpty)
        engine.play(atRate: 1)
        try await waitUntil { sink.rate == 1 }
        sink.advanceClock(to: 4)
        try await waitUntil { ended == 1 }
        XCTAssertEqual(cuts, manifest.intervals)
    }

    func testPreparedMP3WaitsForTheFirstPacketAcrossParserChunks() throws {
        let original = try SyntheticAudioFixtures.vbrMP3Data()
        // The first 16 KiB parser chunk ends after the MPEG header,
        // before a complete packet. Replace the fixture's 45-byte ID3.
        let tag = Data([73, 68, 51, 4, 0, 0, 0, 0, 127, 114]) + Data(repeating: 0, count: 16_370)
        let bytes = tag + original.dropFirst(45)
        let transport = ScriptedHTTPByteTransport()
        let url = URL(string: "https://fixture.invalid/start.mp3")!
        let source = StreamingPCMSource(url: url, transport: transport, manifest: vbrManifest(bytes),
                                        cacheDirectory: tempCacheDir, startupBytesThreshold: 16_384)
        defer { source.close() }
        guard case .pending = source.open(at: 0) else { return XCTFail("Expected a pending open") }
        let task = try XCTUnwrap(transport.tasks.first)
        task.sendResponse(HTTPByteResponse(statusCode: 200, finalURL: url, contentLength: Int64(bytes.count),
                                           acceptsRanges: true, contentType: "audio/mpeg"))
        task.sendData(Data(bytes.prefix(16_384)))
        guard case .pending = source.pollOpen(requestedStartSeconds: 0) else { return XCTFail("Premature open") }
        task.sendData(Data(bytes.dropFirst(16_384)))
        task.finish()
        guard case .ready = source.pollOpen(requestedStartSeconds: 0) else { return XCTFail("Missing MP3") }
        var count = 0
        while case .frames(let chunk) = source.read(maxFrames: 4096) { count += chunk.frameCount }
        XCTAssertEqual(count, 264_600)
    }

    func testUnknownEncoderDropsOnlyAPassedThroughXingPacket() throws {
        var bytes = try SyntheticAudioFixtures.vbrMP3Data()
        let encoder = try XCTUnwrap(bytes.range(of: Data("Lavc".utf8)))
        bytes.replaceSubrange(encoder, with: "Test".utf8)
        let manifest = vbrManifest(bytes, seconds: 96_549.0 / 16_000)
        let url = URL(string: "https://fixture.invalid/xing.mp3")!
        let transport = ScriptedHTTPByteTransport()
        let source = StreamingPCMSource(url: url, transport: transport, manifest: manifest, cacheDirectory: tempCacheDir)
        defer { source.close() }
        guard case .pending = source.open(at: 0) else { return XCTFail("Expected a pending open") }
        let task = try XCTUnwrap(transport.tasks.first)
        task.sendResponse(HTTPByteResponse(statusCode: 200, finalURL: url, contentLength: Int64(bytes.count),
                                           acceptsRanges: true, contentType: "audio/mpeg"))
        task.sendData(bytes)
        task.finish()
        // 45-byte ID3 and 182-byte Xing packet. FFmpeg decodes 231 audio packets.
        for (packet, leading) in [(bytes[45..<227], 1152), (bytes[227...], 0)] {
            let timeline = try XCTUnwrap(PreparedMP3Frames(manifest: manifest, rate: 44_100,
                                                          cache: source.byteSource, firstPacket: packet))
            XCTAssertEqual(timeline.leading, Int64(leading))
            XCTAssertEqual(timeline.count, 266_112)
        }
    }

    func testPreparedMP3RejectsUnprovenLengthAndOverrunAfterID3Footer() throws {
        // ID3v2.4 footer followed by the fixture's original ID3 tag.
        let footer = Data([73, 68, 51, 4, 0, 16, 0, 0, 0, 0, 51, 68, 73, 4, 0, 16, 0, 0, 0, 0])
        let bytes = footer + (try SyntheticAudioFixtures.vbrMP3Data())
        let file = tempCacheDir.appending(path: "footer.mp3")
        try bytes.write(to: file)
        func alignment(_ decoded: Int64, duration: Double = 6) -> PreparedMP3Frames? {
            PreparedMP3Frames(manifest: vbrManifest(bytes, seconds: duration), rate: 44_100,
                              fileURL: file, decodedFrames: decoded)
        }
        XCTAssertNil(alignment(264_600), "Already gapless")
        XCTAssertNil(alignment(266_111), "Wrong packet length")
        XCTAssertNil(alignment(266_112, duration: 5.9), "Wrong manifest")
        let timeline = try XCTUnwrap(alignment(266_112))
        XCTAssertEqual(timeline.leading, 1105)
        let overrun = PCMChunk(channels: [[1]], mediaStartFrame: 266_112,
                               format: PCMFormat(sampleRate: 44_100, channelCount: 1))
        guard case .frames(let preserved) = timeline.read(exact: false, { .frames(overrun) }) else {
            return XCTFail("An estimated seek must play through an apparent overrun")
        }
        XCTAssertEqual(preserved, overrun)
        guard case .fallback(.decoderFailure) = timeline.read({ .frames(overrun) }) else {
            return XCTFail("An exact decode cannot outgrow the verified packet count")
        }
    }

    func testClosingBreakKeepsEveryEarlierFrameAt44100HzWithAndWithoutXing() async throws {
        // Independent durations from decoding these files to the worker's mono 16 kHz PCM.
        let recordings = [
            ("cbr96k", try SyntheticAudioFixtures.cbr96kMP3Data(), 96_549.0 / 16_000,
             "0115608910118bf692e3379efafe3776457b901c50c63092032e152bb888c5a1"),
            ("vbr", try SyntheticAudioFixtures.vbrMP3Data(), 96_000.0 / 16_000,
             "c9d5b4edc20037db62d2c40abe08161889b11d54b3653852cc5ac38c345bdb28")
        ]
        for (id, bytes, duration, digest) in recordings {
            let url = tempCacheDir.appending(path: id + ".mp3")
            try bytes.write(to: url)
            let manifest = PreparedManifest(version: 1, recordingId: id, digest: digest,
                objectVersion: "original", size: Int64(bytes.count), format: "MP3", durationSeconds: duration,
                analysisVersion: "fixture", intervals: [.init(start: 5, end: duration)])
            let grant = PreparedGrant(manifest: manifest, url: URL(string: "https://media.invalid/audio.mp3")!,
                                      expiresAt: Date().timeIntervalSince1970 + 300)
            let local = PlaybackEngineSource(url: url, isCopy: true, manifest: manifest)
            let stream = PlaybackEngineSource(prepared: fixtureStream(grant, bytes: bytes))
            for source in [local, stream] {
                let raw = try await pilotPCM(source, skipping: false, seconds: duration)
                let kept = try await pilotPCM(source, skipping: true, seconds: 5)
                let label = id + (source.isCopy ? " local" : " stream")
                XCTAssertEqual(kept.count, 5 * 44_100, label)
                XCTAssertTrue(kept.elementsEqual(raw.prefix(5 * 44_100)), label)
                XCTAssertEqual(raw.count, id == "vbr" ? 264_600 : 266_112, label)
                if source.isCopy && id == "vbr" {
                    verifyGaplessDownload(local, reference: raw)
                }
            }
        }
    }

    private func verifyGaplessDownload(_ local: PlaybackEngineSource, reference: [Float]) {
        // Compare against an ordinary decode, independently of the prepared playback path.
        // FFprobe reports 1,105 priming and 407 trailing frames on this exact file.
        let ordinary = SampleBufferPlaybackEngine.defaultSourceFactory(.init(url: local.url, isCopy: true))
        defer { ordinary.close() }
        guard case .ready = ordinary.open(at: 0) else { return XCTFail("Expected ordinary MP3") }
        var samples = [Float]()
        while case .frames(let chunk) = ordinary.read(maxFrames: 4096) { samples += chunk.channels[0] }
        if samples.count == 264_600 {
            XCTAssertTrue(reference == samples, "Decoder already removed padding")
        } else {
            XCTAssertEqual(samples.count, 266_112)
            XCTAssertTrue(reference.elementsEqual(samples.dropFirst(1105).dropLast(407)))
        }

        let prepared = SampleBufferPlaybackEngine.defaultSourceFactory(local)
        defer { prepared.close() }
        guard case .ready = prepared.open(at: 0),
              case .ready(let actual) = prepared.seek(to: 4),
              case .frames(let resumed) = prepared.read(maxFrames: 4096) else {
            return XCTFail("Prepared MP3 seek failed")
        }
        XCTAssertEqual(actual, 4, accuracy: 1 / 44_100)
        XCTAssertEqual(resumed.mediaStartFrame, 176_400)
        var end = resumed.mediaEndFrame
        while case .frames(let chunk) = prepared.read(maxFrames: 4096) {
            XCTAssertEqual(chunk.mediaStartFrame, end)
            end = chunk.mediaEndFrame
        }
        XCTAssertEqual(end, 264_600)
    }

    private func preparedFixture(intervals: [PreparedManifest.Interval]) throws -> PlaybackEngineSource {
        let bytes = try SyntheticAudioFixtures.cbr96kMP3Data()
        let manifest = PreparedManifest(version: 1, recordingId: "cbr96k",
            digest: "0115608910118bf692e3379efafe3776457b901c50c63092032e152bb888c5a1",
            objectVersion: "original", size: Int64(bytes.count), format: "MP3", durationSeconds: 6,
            analysisVersion: "fixture", intervals: intervals)
        let url = URL(string: "https://media.invalid/audio?private=fixture")!
        let grant = PreparedGrant(manifest: manifest, url: url, expiresAt: Date().timeIntervalSince1970 + 300)
        return PlaybackEngineSource(prepared: fixtureStream(grant, bytes: bytes))
    }

    private func fixtureStream(_ grant: PreparedGrant, bytes: Data) -> PreparedStream {
        let url = grant.url
        return PreparedStream(grant: grant, send: { request in
            XCTAssertEqual(request.url, url)
            XCTAssertNil(request.value(forHTTPHeaderField: "Authorization"))
            let header = try XCTUnwrap(request.value(forHTTPHeaderField: "Range"))
            let offsets = header.dropFirst(6).split(separator: "-").compactMap { Int($0) }
            guard offsets.count == 2, offsets[0] >= 0, offsets[1] >= offsets[0], offsets[1] < bytes.count else {
                throw URLError(.badServerResponse)
            }
            let fields = ["x-amz-version-id": grant.manifest.objectVersion, "Content-Range": "bytes \(offsets[0])-\(offsets[1])/\(bytes.count)"]
            return (bytes.subdata(in: offsets[0]..<(offsets[1] + 1)),
                    HTTPURLResponse(url: url, statusCode: 206, httpVersion: nil, headerFields: fields)!)
        }, renew: { _ in throw URLError(.userAuthenticationRequired) })
    }

    func testPreparedStreamRebuildsAtTheExactFrameAcrossRateChangesAndInterruption() async throws {
        let source = try preparedFixture(intervals: [.init(start: 0.4, end: 0.9), .init(start: 3.1, end: 3.2)])
        let sink = StreamingTestSampleBufferSink()
        let engine = SampleBufferPlaybackEngine(sink: sink, targetBufferDepthSeconds: 10)
        defer { engine.unload() }
        engine.callbacks.onFallbackToStandard = { _, _, _ in XCTFail("Buffered transition fell back") }
        engine.setAudioEffects(.init())
        engine.load(source: source, at: 0, generation: 1)
        try await waitUntil { engine.isReady && sink.latestBoundaryTime != nil }
        let original = try XCTUnwrap(sink.snapshotEnqueuedChannels().first)
        guard original.count > 220_500 else { return XCTFail("Incomplete MP3") }
        // Stop 441 samples before the cut, off the MP3 packet grid. Re-seeking the
        // decoder here would repeat part of the preceding word or reset its reservoir.
        let prefix = Array(original[17_199..<17_640]) + Array(original[39_690..<52_920])
        var generation = 1
        for rate: Float in [1, 1.5, 3] {
            for smart in [false, true] {
                for boost in [false, true] {
                    engine.unload()
                    generation += 1
                    var skips = [PreparedManifest.Interval]()
                    engine.callbacks.onAdSkipped = { _, interval in skips.append(interval) }
                    engine.setBaseSpeed(1)
                    engine.setAudioEffects(.init(automaticAdSkipping: true))
                    engine.load(source: source, at: 0, generation: generation)
                    try await waitUntil { engine.isReady && (sink.latestBoundaryTime?.seconds ?? 0) > 5 }
                    engine.play(atRate: 1)
                    try await waitUntil { sink.rate == 1 }
                    sink.advanceClock(to: 0.39)
                    engine.pause()
                    try await waitUntil { sink.rate == 0 }
                    engine.setAudioEffects(.init(voiceBoost: boost, smartSpeed: smart, automaticAdSkipping: true))
                    engine.play(atRate: rate)
                    try await waitUntil { sink.rate == rate && (sink.latestBoundaryTime?.seconds ?? 0) > 2 }
                    XCTAssertTrue(skips.isEmpty)
                    XCTAssertEqual(engine.currentTime, 0.39, accuracy: 1e-7)
                    let output = try XCTUnwrap(sink.snapshotEnqueuedChannels().first)
                    guard output.count > 88_200 else { return XCTFail("Lost speech after interruption") }
                    if !boost {
                        XCTAssertTrue(output.starts(with: prefix))
                        XCTAssertTrue(output.suffix(22_050).elementsEqual(original.suffix(22_050)))
                    }
                    // The first post-cut tone is 900 Hz and the last is 1500 Hz.
                    for (tone, cycles) in [(output[2646..<11_466], 180), (output.suffix(17_640).prefix(8820), 300)] {
                        let crossings = zip(tone, tone.dropFirst()).filter { $0 <= 0 && $1 > 0 }.count
                        XCTAssertEqual(Double(crossings), Double(cycles), accuracy: 2)
                    }
                    sink.advanceClock(to: 0.01)
                    try await waitUntil { skips.count == 1 }
                    XCTAssertEqual(engine.currentTime, 0.9, accuracy: 1e-7)
                    sink.advanceClock(to: Double(output.count - 11_025) / 44_100)
                    try await waitUntil { skips.count == 2 }
                    XCTAssertEqual(skips, source.manifest?.intervals)
                    XCTAssertEqual(engine.currentTime, Double(original.count - 11_025) / 44_100, accuracy: 1e-7)
                    let trimmed = original.count - output.count - 17_199 - 26_460
                    if smart { XCTAssertGreaterThan(trimmed, 44_100) } else { XCTAssertEqual(trimmed, 0) }
                    let summary = try XCTUnwrap(engine.takeStretchSummary(at: Date()))
                    XCTAssertEqual(summary.trimmedSeconds, Double(trimmed) / 44_100, accuracy: 1e-7)
                }
            }
        }
    }

    func testMaximumSpeedPlaysThroughWhenThePostBreakBufferIsTooShort() async throws {
        // About 350 ms of decoded audio follows the proposed break. At 3× that
        // is less than 120 ms of playback, and part of it is still silence.
        let source = try preparedFixture(intervals: [.init(start: 1, end: 2.7)])
        let bytes = try SyntheticAudioFixtures.cbr96kMP3Data()
        let transport = ScriptedHTTPByteTransport()
        let sink = StreamingTestSampleBufferSink()
        let engine = makeEngine(sink: sink, transport: transport)
        defer { engine.unload() }
        var endedGenerations = [Int]()
        engine.callbacks.onEnded = { generation, _ in endedGenerations.append(generation) }
        engine.callbacks.onAdSkipped = { _, _ in XCTFail("Unsafe cut at 3×") }
        engine.setBaseSpeed(3)
        engine.setAudioEffects(.init(voiceBoost: true, smartSpeed: true, automaticAdSkipping: true))
        engine.load(source: source, at: 0, generation: 1)
        engine.play(atRate: 3)
        try await waitUntil { transport.tasks.count == 1 }
        let task = transport.tasks[0]
        let url = try XCTUnwrap(source.prepared?.cacheURL)
        let split = 36 * 1024
        transport.dispatch {
            task.sendResponse(HTTPByteResponse(statusCode: 200, finalURL: url, contentLength: Int64(bytes.count),
                                               acceptsRanges: true, contentType: "audio/mpeg"))
            task.sendData(bytes.subdata(in: 0..<split))
        }
        // Playback can start on the first second while the reader waits for more bytes.
        // Keep the rest of the response withheld until the original marker is queued.
        try await waitUntil { engine.isReady && sink.rate == 3 && sink.totalEnqueuedFrames >= 52_920 }
        XCTAssertNil(sink.latestBoundaryTime)
        let audio = try XCTUnwrap(sink.snapshotEnqueuedChannels().first)
        guard audio.count >= 52_920 else { return XCTFail("Playback stopped at the break") }
        let marker = audio[44_100..<52_920]
        let cycles = zip(marker, marker.dropFirst()).filter { $0 <= 0 && $1 > 0 }.count
        XCTAssertEqual(Double(cycles), 180, accuracy: 2, "Keep the original 900 Hz passage")
        transport.dispatch {
            task.sendData(bytes.subdata(in: split..<bytes.count))
            task.finish()
        }
        try await waitUntil { (sink.latestBoundaryTime?.seconds ?? 0) > 4 }
        // Preserve the exact EOF frame. Converting through seconds can stop one frame short.
        let end = try XCTUnwrap(sink.latestBoundaryTime)
        XCTAssertEqual(end, CMTime(value: Int64(sink.totalEnqueuedFrames), timescale: 44_100))
        sink.advanceClock(to: end)
        try await waitUntil { engine.transportStatus == .paused && endedGenerations == [1] }
        XCTAssertEqual(transport.tasks.count, 1)
    }

    func testOpeningBreakHoldsAcrossADelayedPreparedRangeBeforePlaying() async throws {
        let source = try preparedFixture(intervals: [.init(start: 0, end: 4)])
        let bytes = try SyntheticAudioFixtures.cbr96kMP3Data()
        let transport = ScriptedHTTPByteTransport()
        let sink = StreamingTestSampleBufferSink()
        let engine = makeEngine(sink: sink, transport: transport)
        defer { engine.unload() }
        var cuts = [PreparedManifest.Interval]()
        engine.callbacks.onAdSkipped = { _, cut in cuts.append(cut) }
        engine.setAudioEffects(.init(automaticAdSkipping: true))
        engine.load(source: source, at: 0, generation: 1)
        engine.play(atRate: 1)
        try await waitUntil { transport.tasks.count == 1 }
        let task = try XCTUnwrap(transport.tasks.first)
        let url = try XCTUnwrap(source.prepared?.cacheURL)
        let split = 36 * 1024 // Approximately three seconds of the four-second opening.
        transport.dispatch {
            task.sendResponse(HTTPByteResponse(statusCode: 200, finalURL: url, contentLength: Int64(bytes.count),
                                               acceptsRanges: true, contentType: "audio/mpeg"))
            task.sendData(bytes.subdata(in: 0..<split))
        }
        try await waitUntil { engine.isReady }
        XCTAssertEqual(sink.totalEnqueuedFrames, 0)
        XCTAssertTrue(cuts.isEmpty)
        transport.dispatch {
            task.sendData(bytes.subdata(in: split..<bytes.count))
            task.finish()
        }
        try await waitUntil { engine.transportStatus == .playing && sink.latestBoundaryTime != nil }
        let end = try XCTUnwrap(sink.latestBoundaryTime)
        sink.advanceClock(to: end)
        try await waitUntil { engine.transportStatus == .paused }
        XCTAssertEqual(cuts, [.init(start: 0, end: 4)])
        XCTAssertEqual(end.seconds, 2, accuracy: 0.1)
    }

    func testPinnedStreamCutsOnlyBufferedAdsAndKeepsEveryOtherSample() async throws {
        let source = try preparedFixture(intervals: [.init(start: 0, end: 0.25), .init(start: 2, end: 4)])
        let sink = StreamingTestSampleBufferSink()
        let engine = SampleBufferPlaybackEngine(sink: sink, targetBufferDepthSeconds: 10)
        defer { engine.unload() }
        var skips = [PreparedManifest.Interval]()
        engine.callbacks.onAdSkipped = { _, interval in skips.append(interval) }
        engine.setAudioEffects(PlaybackEngineEffects())
        engine.load(source: source, at: 0, generation: 1)
        try await waitUntil { engine.isReady && sink.latestBoundaryTime != nil }
        let unedited = try XCTUnwrap(sink.snapshotEnqueuedChannels().first)
        XCTAssertGreaterThan(unedited.count, 176_400)
        engine.unload()
        engine.setAudioEffects(PlaybackEngineEffects(automaticAdSkipping: true))
        engine.load(source: source, at: 0, generation: 2)
        try await waitUntil { engine.isReady && (sink.latestBoundaryTime?.seconds ?? 0) > 3 }
        let expected = Array(unedited[11_025..<88_200]) + Array(unedited[176_400...])
        XCTAssertTrue(sink.snapshotEnqueuedChannels().first == expected)
        XCTAssertTrue(skips.isEmpty)
        engine.play(atRate: 1)
        try await waitUntil { engine.transportStatus == .playing }
        sink.advanceClock(to: 2)
        try await waitUntil { skips.count == 2 }
        XCTAssertEqual(engine.currentTime, 4.25, accuracy: 0.0001)
        XCTAssertEqual(skips, source.manifest?.intervals)

        // The same decoder runs out of bytes inside the second break. Play the whole
        // break and all later speech, without waiting for a speculative range request.
        let bytes = try SyntheticAudioFixtures.cbr96kMP3Data()
        let transport = ScriptedHTTPByteTransport()
        let slowSink = StreamingTestSampleBufferSink()
        let slow = makeEngine(sink: slowSink, transport: transport)
        defer { slow.unload() }
        var heard = [PreparedManifest.Interval]()
        slow.callbacks.onAdSkipped = { _, interval in heard.append(interval) }
        slow.setAudioEffects(PlaybackEngineEffects(automaticAdSkipping: true))
        slow.load(source: source, at: 0, generation: 3)
        slow.play(atRate: 1)
        try await waitUntil { transport.tasks.count == 1 }
        let task = transport.tasks[0]
        let url = try XCTUnwrap(source.prepared?.cacheURL)
        let split = 36 * 1024
        transport.dispatch {
            task.sendResponse(HTTPByteResponse(statusCode: 200, finalURL: url, contentLength: Int64(bytes.count),
                                               acceptsRanges: true, contentType: "audio/mpeg"))
            task.sendData(bytes.subdata(in: 0..<split))
        }
        try await waitUntil { slowSink.totalEnqueuedFrames > 88_200 && slow.transportStatus == .playing }
        transport.dispatch {
            task.sendData(bytes.subdata(in: split..<bytes.count))
            task.finish()
        }
        try await waitUntil { slowSink.latestBoundaryTime != nil }
        XCTAssertTrue(slowSink.snapshotEnqueuedChannels().first == Array(unedited.dropFirst(11_025)))
        let boundary = try XCTUnwrap(slowSink.latestBoundaryTime)
        slowSink.advanceClock(to: boundary.seconds)
        try await waitUntil { slow.transportStatus == .paused }
        XCTAssertEqual(heard, [.init(start: 0, end: 0.25)])
        XCTAssertEqual(transport.tasks.count, 1)
    }

    func testBothEnginesOpenTheSamePrivateRecordingUsingOnlySignedRanges() async throws {
        let source = try preparedFixture(intervals: [])
        let standard = AVQueuePlaybackEngine()
        defer { standard.unload() }
        standard.load(source: source, at: 0, generation: 1)
        try await waitUntil { standard.isReady || standard.hasFailedLoad }
        XCTAssertTrue(standard.isReady)
        XCTAssertEqual(standard.loadedURL, source.url)
        standard.unload()

        let sink = StreamingTestSampleBufferSink()
        let custom = SampleBufferPlaybackEngine(sink: sink)
        defer { custom.unload() }
        custom.callbacks.onFallbackToStandard = { _, _, _ in XCTFail("Unexpected fallback") }
        custom.load(source: source, at: 0, generation: 2)
        custom.play(atRate: 1)
        // The worker pumps frames before dispatching readiness and duration to the main actor.
        try await waitUntil { custom.isReady && custom.transportStatus == .playing && sink.totalEnqueuedFrames > 0 }
        XCTAssertEqual(try XCTUnwrap(custom.duration), 6, accuracy: 0.25)
        XCTAssertEqual((custom.chapterAsset as? AVURLAsset)?.url, source.url)
    }

    func testStartupPollCannotCombineAnEmptyPrefixWithLaterEOF() throws {
        let transport = ScriptedHTTPByteTransport()
        let url = URL(string: "https://fixture.invalid/start.mp3")!
        let source = StreamingPCMSource(url: url, transport: transport, cacheDirectory: tempCacheDir)
        defer { source.close() }
        guard case .pending = source.open(at: 0) else { return XCTFail("Expected a pending open") }
        let before = source.byteSource.startup
        let task = try XCTUnwrap(transport.tasks.first)
        let bytes = try SyntheticAudioFixtures.cbr96kMP3Data()
        task.sendResponse(HTTPByteResponse(statusCode: 200, finalURL: url,
            contentLength: Int64(bytes.count), acceptsRanges: true, contentType: "audio/mpeg"))
        task.sendData(bytes)
        task.finish()
        guard case .pending = source.pollOpen(startup: before) else { return XCTFail("Mixed startup observations") }
        guard case .ready = source.pollOpen(requestedStartSeconds: 0) else { return XCTFail("Unexpected fallback") }
        XCTAssertEqual(cacheFileNames().count, 1)
    }

    func testGenuinelyEmptyStreamStillFallsBackAtEOF() throws {
        let transport = ScriptedHTTPByteTransport()
        let url = URL(string: "https://fixture.invalid/empty.mp3")!
        let source = StreamingPCMSource(url: url, transport: transport, cacheDirectory: tempCacheDir)
        guard case .pending = source.open(at: 0) else { return XCTFail("Expected a pending open") }
        let task = try XCTUnwrap(transport.tasks.first)
        task.sendResponse(HTTPByteResponse(statusCode: 200, finalURL: url, contentType: "audio/mpeg"))
        task.finish()
        guard case .fallback(.unsupportedFormat) = source.pollOpen(requestedStartSeconds: 0) else {
            return XCTFail("Empty EOF should fall back")
        }
        XCTAssertTrue(cacheFileNames().isEmpty)
    }

    func testCacheCleanupOnEpisodeSwitchStopAndStreamToDownloadSwap() async throws {
        let mp3Data = try SyntheticAudioFixtures.cbr96kMP3Data()
        let localCopyURL = try SyntheticAudioFixtures.writeMonoMP3()
        defer { try? FileManager.default.removeItem(at: localCopyURL) }

        let transport = ScriptedHTTPByteTransport()
        let sink = StreamingTestSampleBufferSink()
        let custom = makeEngine(sink: sink, transport: transport, targetBufferDepthSeconds: 10.0)
        let standard = StubStreamingStandardEngine()

        // Mirrors QueuePlayer's production routing policy: both copies and remote streams (including Previews)
        // route to SampleBufferPlaybackEngine when Smart Speed is on; HLS URLs fall back silently.
        let coordinator = DualEngineCoordinator(
            standardEngine: standard,
            makeCustomEngine: { custom },
            customEngineAvailability: { source in
                if !source.isCopy && PlaybackEngineSupport.isHLSURL(source.url) {
                    return .unsupported(.hlsStream)
                }
                return .supported
            }
        )
        defer { coordinator.unload() }

        transport.onStart = { task in
            task.sendResponse(HTTPByteResponse(
                statusCode: 200,
                finalURL: task.request.url,
                contentLength: Int64(mp3Data.count),
                acceptsRanges: true,
                contentType: "audio/mpeg"
            ))
            task.sendData(mp3Data)
            task.finish()
        }

        var readyGenerations: [Int] = []
        coordinator.onFallbackLogged = { _, _ in XCTFail("Unexpected engine fallback") }
        coordinator.callbacks.onReady = { gen, _, _ in readyGenerations.append(gen) }
        _ = coordinator.setAudioEffects(PlaybackEngineEffects(voiceBoost: false, smartSpeed: true))

        // 1. Load Preview episode stream -> uses sample-buffer engine and creates 1 bounded cache file.
        let previewURL = URL(string: "https://cdn.example.com/preview/ep-1.mp3")!
        let previewLoad = coordinator.load(source: PlaybackEngineSource(url: previewURL, isCopy: false), at: 0)
        XCTAssertEqual(previewLoad.engine, .sampleBuffer)
        try await waitUntil { readyGenerations.contains(previewLoad.generation) }

        let filesAfterEp1 = cacheFileNames()
        XCTAssertEqual(filesAfterEp1.count, 1)
        let ep1CacheFile = try XCTUnwrap(filesAfterEp1.first)

        // 2. Switch to Episode 2 stream -> Episode 1 cache file is deleted immediately; only 1 cache file exists!
        let ep2URL = URL(string: "https://cdn.example.com/subscribed/ep-2.mp3")!
        let ep2Load = coordinator.load(source: PlaybackEngineSource(url: ep2URL, isCopy: false), at: 0)
        XCTAssertEqual(ep2Load.engine, .sampleBuffer)
        try await waitUntil { readyGenerations.contains(ep2Load.generation) }

        let filesAfterEp2 = cacheFileNames()
        XCTAssertEqual(filesAfterEp2.count, 1)
        XCTAssertNotEqual(try XCTUnwrap(filesAfterEp2.first), ep1CacheFile)

        // 3. Stream-to-download swap (`swapSource`) -> deletes stream cache file and plays local copy offline!
        let swapLoad = coordinator.swapSource(to: PlaybackEngineSource(url: localCopyURL, isCopy: true), at: 1.0)
        XCTAssertEqual(swapLoad.engine, .sampleBuffer)
        try await waitUntil { readyGenerations.contains(swapLoad.generation) }
        XCTAssertTrue(cacheFileNames().isEmpty)

        // 4. Reload stream, then stop (`unload`) -> cache file deleted cleanly!
        let ep3Load = coordinator.load(source: PlaybackEngineSource(url: previewURL, isCopy: false), at: 0)
        try await waitUntil { readyGenerations.contains(ep3Load.generation) }
        XCTAssertEqual(cacheFileNames().count, 1)

        XCTAssertTrue(standard.loadedSources.isEmpty)
        coordinator.unload()
        try await waitUntil { self.cacheFileNames().isEmpty }
    }

    // MARK: - 11. Code review regression tests

    func testForwardRangeSeekThenBackwardSeekIntoCachedPrefixPlaysAcrossMiddleGapToTrueEOF() async throws {
        let mp3Data = try SyntheticAudioFixtures.cbr96kMP3Data()
        let transport = ScriptedHTTPByteTransport()
        let sink = StreamingTestSampleBufferSink()
        let engine = makeEngine(sink: sink, transport: transport, targetBufferDepthSeconds: 10.0)
        defer { engine.unload() }

        let streamURL = URL(string: "https://cdn.example.com/episodes/middle-gap.mp3")!
        let initialSliceSize = 36 * 1024

        transport.onStart = { task in
            if let byteRange = task.request.byteRange {
                let start = Int(byteRange.start)
                let end = byteRange.end.map { min(Int($0), mp3Data.count - 1) } ?? (mp3Data.count - 1)
                let slice = mp3Data.subdata(in: start..<(end + 1))
                task.sendResponse(HTTPByteResponse(
                    statusCode: 206,
                    finalURL: streamURL,
                    contentLength: Int64(slice.count),
                    contentRange: HTTPContentRange(start: Int64(start), end: Int64(end), totalLength: Int64(mp3Data.count)),
                    acceptsRanges: true,
                    contentType: "audio/mpeg",
                    eTag: "\"gap-etag\""
                ))
                task.sendData(slice)
                task.finish()
            } else {
                // Deliver only the first 36 KB (~3.0 s) and leave sequential open.
                task.sendResponse(HTTPByteResponse(
                    statusCode: 200,
                    finalURL: streamURL,
                    contentLength: Int64(mp3Data.count),
                    acceptsRanges: true,
                    contentType: "audio/mpeg",
                    eTag: "\"gap-etag\""
                ))
                task.sendData(mp3Data.subdata(in: 0..<initialSliceSize))
            }
        }

        var ready = false
        var ended = false
        engine.callbacks.onReady = { _, _, _ in ready = true }
        engine.callbacks.onEnded = { _, _ in ended = true }

        engine.setBaseSpeed(1.0)
        engine.setAudioEffects(PlaybackEngineEffects(voiceBoost: false, smartSpeed: true))
        engine.load(source: PlaybackEngineSource(url: streamURL, isCopy: false), at: 0, generation: 1)
        engine.play(atRate: 1.0)

        try await waitUntil { ready && engine.transportStatus == .playing && sink.totalEnqueuedFrames > 0 }

        // 1. Seek forward to 4.9 s -> 206 cancels sequential, leaving ~3.0..4.9 s uncached!
        var seek1Done = false
        engine.seek(to: 4.9) { ok in seek1Done = ok }
        try await waitUntil { seek1Done && transport.requests.count == 2 && sink.latestBoundaryTime != nil }

        // 2. Seek backward into cached prefix (0.5 s) -> must cross the uncached middle gap via Range
        //    and play continuously all the way to true EOF (NOT premature EOF at 36 KB)!
        var seek2Done = false
        engine.seek(to: 0.5) { ok in seek2Done = ok }
        try await waitUntil { seek2Done && transport.requests.count == 3 && sink.latestBoundaryTime != nil }

        let gapRangeReq = transport.requests[2]
        XCTAssertEqual(gapRangeReq.byteRange, HTTPByteRange(start: Int64(initialSliceSize), end: nil))
        XCTAssertEqual(gapRangeReq.ifRange, "\"gap-etag\"")

        let fullBoundary = try XCTUnwrap(sink.latestBoundaryTime)
        // Remaining 5.5 s of media with ~2.26 s trimmed -> ~3.24 s rendered (premature EOF at 3.0 s would be ~1.2 s).
        XCTAssertGreaterThan(fullBoundary.seconds, 2.5)
        XCTAssertEqual(fullBoundary.seconds, 3.24, accuracy: 0.35)

        sink.advanceClock(to: fullBoundary.seconds + 0.05)
        try await waitUntil { ended }
    }

    func testNonOptimizedM4ATailRangeFailureFailsOrFallsBackPromptlyWithoutTimeoutLoop() async throws {
        let m4aData = try SyntheticAudioFixtures.nonOptimizedM4AData()
        let initialSliceSize = 36 * 1024

        // Case A: HTTP 500 error on tail Range while sequential stays open -> fast fallback to standard engine (< 2 s).
        do {
            let transport = ScriptedHTTPByteTransport()
            let sink = StreamingTestSampleBufferSink()
            let custom = makeEngine(sink: sink, transport: transport, targetBufferDepthSeconds: 1.5)
            let standard = StubStreamingStandardEngine()
            let coordinator = DualEngineCoordinator(
                standardEngine: standard,
                makeCustomEngine: { custom },
                customEngineAvailability: { _ in .supported }
            )
            defer { coordinator.unload() }

            let streamURL = URL(string: "https://cdn.example.com/episodes/moov-range-500.m4a")!
            transport.onStart = { task in
                if task.request.byteRange != nil {
                    task.sendResponse(HTTPByteResponse(statusCode: 500, finalURL: streamURL))
                } else {
                    task.sendResponse(HTTPByteResponse(
                        statusCode: 200,
                        finalURL: streamURL,
                        contentLength: Int64(m4aData.count),
                        acceptsRanges: true,
                        contentType: "audio/mp4"
                    ))
                    task.sendData(m4aData.subdata(in: 0..<initialSliceSize))
                }
            }

            var fallbackLogs: [LogDetails] = []
            coordinator.onFallbackLogged = { details, _ in fallbackLogs.append(details) }

            let startedAt = Date()
            _ = coordinator.setAudioEffects(PlaybackEngineEffects(voiceBoost: false, smartSpeed: true))
            _ = coordinator.load(source: PlaybackEngineSource(url: streamURL, isCopy: false), at: 0)
            coordinator.play(atRate: 1.0)

            try await waitUntil(timeout: 3.0) { coordinator.activeKind == .standard }
            let elapsed = Date().timeIntervalSince(startedAt)

            XCTAssertLessThan(elapsed, 2.0, "Non-optimized M4A Range 500 must fall back immediately, not loop for 15 s")
            let rangeRequests = transport.requests.filter { $0.byteRange != nil }
            XCTAssertEqual(rangeRequests.count, 1)
            XCTAssertEqual(fallbackLogs.count, 1)
            XCTAssertTrue(fallbackLogs[0].text.contains("reason=non-optimized-container"))
        }

        // Case B: Network error on tail Range while sequential stays open -> fast engine failure (< 2 s, 1 Range attempt).
        do {
            let transport = ScriptedHTTPByteTransport()
            let sink = StreamingTestSampleBufferSink()
            let engine = makeEngine(sink: sink, transport: transport, targetBufferDepthSeconds: 1.5)
            defer { engine.unload() }

            let streamURL = URL(string: "https://cdn.example.com/episodes/moov-range-neterr.m4a")!
            transport.onStart = { task in
                if task.request.byteRange != nil {
                    task.finish(error: URLError(.networkConnectionLost))
                } else {
                    task.sendResponse(HTTPByteResponse(
                        statusCode: 200,
                        finalURL: streamURL,
                        contentLength: Int64(m4aData.count),
                        acceptsRanges: true,
                        contentType: "audio/mp4"
                    ))
                    task.sendData(m4aData.subdata(in: 0..<initialSliceSize))
                }
            }

            var failedError: Error?
            engine.callbacks.onFailed = { _, error, _ in failedError = error }

            let startedAt = Date()
            engine.setAudioEffects(PlaybackEngineEffects(voiceBoost: false, smartSpeed: true))
            engine.load(source: PlaybackEngineSource(url: streamURL, isCopy: false), at: 0, generation: 1)
            engine.play(atRate: 1.0)

            try await waitUntil(timeout: 3.0) { failedError != nil }
            let elapsed = Date().timeIntervalSince(startedAt)

            XCTAssertLessThan(elapsed, 2.0, "Non-optimized M4A Range network error must fail fast, not loop for 15 s")
            let rangeRequests = transport.requests.filter { $0.byteRange != nil }
            XCTAssertEqual(rangeRequests.count, 1)
            XCTAssertTrue(Failure(failedError).isNetwork)
        }
    }

    func testForwardRangeSeekWithTrailingID3v1TagFinishesAtEOFWithoutFallback() async throws {
        // Append a 128-byte ID3v1 tag (`TAG` + 125 bytes of metadata/padding).
        var id3v1 = Data("TAG".utf8)
        id3v1.append(Data("Episode Title".utf8))
        id3v1.append(Data(repeating: 0x00, count: 128 - id3v1.count))
        XCTAssertEqual(id3v1.count, 128)
        let mp3WithID3v1 = try SyntheticAudioFixtures.cbr96kMP3Data() + id3v1

        let transport = ScriptedHTTPByteTransport()
        let sink = StreamingTestSampleBufferSink()
        let custom = makeEngine(sink: sink, transport: transport, targetBufferDepthSeconds: 10.0)
        let standard = StubStreamingStandardEngine()
        let coordinator = DualEngineCoordinator(
            standardEngine: standard,
            makeCustomEngine: { custom },
            customEngineAvailability: { _ in .supported }
        )
        defer { coordinator.unload() }

        let streamURL = URL(string: "https://cdn.example.com/episodes/trailing-id3v1.mp3")!
        let initialSliceSize = 36 * 1024

        transport.onStart = { task in
            if let byteRange = task.request.byteRange {
                let start = Int(byteRange.start)
                let slice = mp3WithID3v1.subdata(in: start..<mp3WithID3v1.count)
                task.sendResponse(HTTPByteResponse(
                    statusCode: 206,
                    finalURL: streamURL,
                    contentLength: Int64(slice.count),
                    contentRange: HTTPContentRange(start: Int64(start), end: Int64(mp3WithID3v1.count - 1), totalLength: Int64(mp3WithID3v1.count)),
                    acceptsRanges: true,
                    contentType: "audio/mpeg",
                    eTag: "\"id3v1-etag\""
                ))
                task.sendData(slice)
                task.finish()
            } else {
                task.sendResponse(HTTPByteResponse(
                    statusCode: 200,
                    finalURL: streamURL,
                    contentLength: Int64(mp3WithID3v1.count),
                    acceptsRanges: true,
                    contentType: "audio/mpeg",
                    eTag: "\"id3v1-etag\""
                ))
                task.sendData(mp3WithID3v1.subdata(in: 0..<initialSliceSize))
            }
        }

        var ready = false
        var ended = false
        var fallbackLogs: [LogDetails] = []
        coordinator.callbacks.onReady = { _, _, _ in ready = true }
        coordinator.callbacks.onEnded = { _, _ in ended = true }
        coordinator.onFallbackLogged = { details, _ in fallbackLogs.append(details) }

        _ = coordinator.setAudioEffects(PlaybackEngineEffects(voiceBoost: false, smartSpeed: true))
        _ = coordinator.load(source: PlaybackEngineSource(url: streamURL, isCopy: false), at: 0)
        coordinator.play(atRate: 1.0)
        try await waitUntil { ready && custom.transportStatus == .playing }

        // Forward Range seek cancels sequential (`isAtSequentialEOF == false`) and streams to EOF + trailing ID3v1 tag.
        var seekDone = false
        coordinator.seek(to: 4.7) { ok in seekDone = ok }
        try await waitUntil { seekDone && transport.requests.count == 2 && sink.latestBoundaryTime != nil }

        XCTAssertEqual(coordinator.activeKind, .sampleBuffer)
        XCTAssertTrue(fallbackLogs.isEmpty)

        let boundary = try XCTUnwrap(sink.latestBoundaryTime)
        XCTAssertEqual(boundary.seconds, 1.3, accuracy: 0.35)
        sink.advanceClock(to: boundary.seconds + 0.05)
        try await waitUntil { ended }
        XCTAssertEqual(coordinator.activeKind, .sampleBuffer)
    }

    func testLiveVoiceBoostToggleOnNonRangeStreamDoesNotSeekOrFallbackAndAppliesToSubsequentChunks() async throws {
        let mp3Data = try SyntheticAudioFixtures.cbr96kMP3Data()
        let streamURL = URL(string: "https://cdn.example.com/episodes/no-range-voiceboost.mp3")!
        let initialSliceSize = 36 * 1024

        // 1. Capture baseline bypass samples (Voice Boost OFF throughout).
        let bypassTail: [Float]
        do {
            let transport = ScriptedHTTPByteTransport()
            let sink = StreamingTestSampleBufferSink()
            let engine = makeEngine(sink: sink, transport: transport, targetBufferDepthSeconds: 0.75)
            defer { engine.unload() }

            transport.onStart = { task in
                task.sendResponse(HTTPByteResponse(
                    statusCode: 200,
                    finalURL: streamURL,
                    contentLength: Int64(mp3Data.count),
                    acceptsRanges: false,
                    contentType: "audio/mpeg"
                ))
                task.sendData(mp3Data)
                task.finish()
            }

            var ready = false
            engine.callbacks.onReady = { _, _, _ in ready = true }
            engine.setBaseSpeed(1.0)
            engine.setAudioEffects(PlaybackEngineEffects(voiceBoost: false, smartSpeed: true))
            engine.load(source: PlaybackEngineSource(url: streamURL, isCopy: false), at: 0, generation: 1)
            engine.play(atRate: 1.0)
            try await waitUntil { ready && engine.transportStatus == .playing }

            var cursor = 0.0
            while sink.latestBoundaryTime == nil && cursor < 6.0 {
                cursor += 0.5
                sink.advanceClock(to: cursor)
                try await Task.sleep(nanoseconds: 25_000_000)
            }
            try await waitUntil { sink.latestBoundaryTime != nil }
            let allBypass = sink.snapshotEnqueuedChannels()[0]
            XCTAssertGreaterThan(allBypass.count, 44_100)
            bypassTail = Array(allBypass.suffix(22_050))
        }

        // 2. Run on a non-Range stream, start with Voice Boost OFF, toggle ON mid-stream ->
        //    must NOT flush, seek, issue any extra HTTP request, or fall back, and must boost subsequent chunks!
        let transport = ScriptedHTTPByteTransport()
        let sink = StreamingTestSampleBufferSink()
        let custom = makeEngine(sink: sink, transport: transport, targetBufferDepthSeconds: 0.75)
        let standard = StubStreamingStandardEngine()
        let coordinator = DualEngineCoordinator(
            standardEngine: standard,
            makeCustomEngine: { custom },
            customEngineAvailability: { _ in .supported }
        )
        defer { coordinator.unload() }

        var ready = false
        var ended = false
        var fallbackLogs: [LogDetails] = []
        coordinator.callbacks.onReady = { _, _, _ in ready = true }
        coordinator.callbacks.onEnded = { _, _ in ended = true }
        coordinator.onFallbackLogged = { details, _ in fallbackLogs.append(details) }

        _ = coordinator.setAudioEffects(PlaybackEngineEffects(voiceBoost: false, smartSpeed: true))
        _ = coordinator.load(source: PlaybackEngineSource(url: streamURL, isCopy: false), at: 0)
        coordinator.play(atRate: 1.0)

        try await waitUntil { transport.tasks.count == 1 }
        let seqTask = transport.tasks[0]
        transport.dispatch {
            seqTask.sendResponse(HTTPByteResponse(
                statusCode: 200,
                finalURL: streamURL,
                contentLength: Int64(mp3Data.count),
                acceptsRanges: false,
                contentType: "audio/mpeg"
            ))
            seqTask.sendData(mp3Data.subdata(in: 0..<initialSliceSize))
        }

        try await waitUntil { ready && custom.transportStatus == .playing && sink.totalEnqueuedFrames > 0 }
        let flushesBeforeToggle = sink.flushCount

        // Toggle Voice Boost ON live mid-stream.
        let updateResult = coordinator.setAudioEffects(PlaybackEngineEffects(voiceBoost: true, smartSpeed: true))
        XCTAssertEqual(updateResult, .updatedInPlace(engine: .sampleBuffer))

        // Deliver the remaining bytes and advance clock so subsequent chunks are decoded with Voice Boost ON.
        transport.dispatch {
            seqTask.sendData(mp3Data.subdata(in: initialSliceSize..<mp3Data.count))
            seqTask.finish()
        }

        var cursor = 0.0
        while sink.latestBoundaryTime == nil && cursor < 6.0 {
            cursor += 0.5
            sink.advanceClock(to: cursor)
            try await Task.sleep(nanoseconds: 25_000_000)
        }
        try await waitUntil { sink.latestBoundaryTime != nil }

        XCTAssertEqual(coordinator.activeKind, .sampleBuffer)
        XCTAssertTrue(fallbackLogs.isEmpty)
        XCTAssertEqual(sink.flushCount, flushesBeforeToggle, "Live Voice Boost toggle on stream must not flush or seek")
        XCTAssertEqual(transport.requests.count, 1, "Live Voice Boost toggle on stream must not issue extra requests")
        XCTAssertEqual(custom.transportStatus, .playing)

        let allToggled = sink.snapshotEnqueuedChannels()[0]
        XCTAssertGreaterThan(allToggled.count, 44_100)
        let boostedTail = Array(allToggled.suffix(22_050))
        XCTAssertTrue(boostedTail.allSatisfy { $0.isFinite && abs($0) <= 1.0 })
        XCTAssertNotEqual(boostedTail, bypassTail)
        XCTAssertGreaterThan(
            rmsDb(boostedTail),
            rmsDb(bypassTail) + 1.0,
            "Voice Boost must be applied to subsequent decoded stream chunks"
        )

        let boundary = try XCTUnwrap(sink.latestBoundaryTime)
        sink.advanceClock(to: boundary.seconds + 0.05)
        try await waitUntil { ended }
    }

    func testForwardSeekIntoUnbufferedStreamReportsWaitingThenResumesPlayingWhenRangeArrives() async throws {
        let mp3Data = try SyntheticAudioFixtures.cbr96kMP3Data()
        let transport = ScriptedHTTPByteTransport()
        let sink = StreamingTestSampleBufferSink()
        let engine = makeEngine(sink: sink, transport: transport, targetBufferDepthSeconds: 10.0)
        defer { engine.unload() }

        let streamURL = URL(string: "https://cdn.example.com/episodes/seek-waiting.mp3")!
        let initialSliceSize = 36 * 1024

        var ready = false
        var ended = false
        var observedStatuses: [PlaybackEngineTransportStatus] = []
        engine.callbacks.onReady = { _, _, _ in ready = true }
        engine.callbacks.onEnded = { _, _ in ended = true }
        engine.callbacks.onStatusChanged = { _, status, _, _, _ in
            observedStatuses.append(status)
        }

        engine.setBaseSpeed(1.0)
        engine.setAudioEffects(PlaybackEngineEffects(voiceBoost: false, smartSpeed: true))
        engine.load(source: PlaybackEngineSource(url: streamURL, isCopy: false), at: 0, generation: 1)
        engine.play(atRate: 1.0)

        try await waitUntil { transport.tasks.count == 1 }
        let seqTask = transport.tasks[0]
        transport.dispatch {
            seqTask.sendResponse(HTTPByteResponse(
                statusCode: 200,
                finalURL: streamURL,
                contentLength: Int64(mp3Data.count),
                acceptsRanges: true,
                contentType: "audio/mpeg",
                eTag: "\"wait-v1\""
            ))
            seqTask.sendData(mp3Data.subdata(in: 0..<initialSliceSize))
        }

        try await waitUntil { ready && engine.transportStatus == .playing }
        observedStatuses.removeAll()

        // Seek forward into unbuffered bytes while holding the Range response -> MUST report `.waiting`!
        var seekDone = false
        engine.seek(to: 4.7) { ok in seekDone = ok }

        try await waitUntil {
            seekDone && transport.tasks.count == 2 && engine.transportStatus == .waiting && engine.isOutOfAudio
        }
        XCTAssertEqual(sink.rate, 0)
        XCTAssertTrue(observedStatuses.contains(.waiting))

        // Now deliver 206 + Range bytes -> MUST resume `.playing` cleanly and reach EOF!
        let rangeTask = transport.tasks[1]
        let start = Int(try XCTUnwrap(rangeTask.request.byteRange?.start))
        let slice = mp3Data.subdata(in: start..<mp3Data.count)
        transport.dispatch {
            rangeTask.sendResponse(HTTPByteResponse(
                statusCode: 206,
                finalURL: streamURL,
                contentLength: Int64(slice.count),
                contentRange: HTTPContentRange(start: Int64(start), end: Int64(mp3Data.count - 1), totalLength: Int64(mp3Data.count)),
                acceptsRanges: true,
                contentType: "audio/mpeg",
                eTag: "\"wait-v1\""
            ))
            rangeTask.sendData(slice)
            rangeTask.finish()
        }

        try await waitUntil { engine.transportStatus == .playing && sink.latestBoundaryTime != nil }
        XCTAssertEqual(sink.rate, 1.0)

        let boundary = try XCTUnwrap(sink.latestBoundaryTime)
        sink.advanceClock(to: boundary.seconds + 0.05)
        try await waitUntil { ended }
    }

    func testStreamCacheFileDeletedAutomaticallyOnEpisodeFinishAndSupportsSeekAndReplayAfterEnd() async throws {
        let mp3Data = try SyntheticAudioFixtures.cbr96kMP3Data()
        let transport = ScriptedHTTPByteTransport()
        let sink = StreamingTestSampleBufferSink()
        let engine = makeEngine(sink: sink, transport: transport, targetBufferDepthSeconds: 10.0)
        defer { engine.unload() }

        let streamURL = URL(string: "https://cdn.example.com/episodes/eof-cleanup.mp3")!
        transport.onStart = { task in
            task.sendResponse(HTTPByteResponse(
                statusCode: 200,
                finalURL: streamURL,
                contentLength: Int64(mp3Data.count),
                acceptsRanges: true,
                contentType: "audio/mpeg",
                eTag: "\"eof-v1\""
            ))
            task.sendData(mp3Data)
            task.finish()
        }

        var readyCount = 0
        var endedGenerations: [Int] = []
        engine.callbacks.onReady = { _, _, _ in readyCount += 1 }
        engine.callbacks.onEnded = { gen, _ in endedGenerations.append(gen) }

        engine.setBaseSpeed(1.0)
        engine.setAudioEffects(PlaybackEngineEffects(voiceBoost: false, smartSpeed: true))
        engine.load(source: PlaybackEngineSource(url: streamURL, isCopy: false), at: 0, generation: 1)
        engine.play(atRate: 1.0)

        try await waitUntil { readyCount == 1 && engine.transportStatus == .playing && sink.latestBoundaryTime != nil }
        XCTAssertEqual(cacheFileNames().count, 1)

        // Advance to EOF -> `onEnded` fires AND temporary stream cache file is deleted automatically
        // WITHOUT calling `unload()` or switching episodes!
        let firstBoundary = try XCTUnwrap(sink.latestBoundaryTime)
        sink.advanceClock(to: firstBoundary.seconds + 0.05)
        try await waitUntil { endedGenerations == [1] }

        XCTAssertTrue(cacheFileNames().isEmpty, "Finished stream temp cache file must be deleted automatically on EOF")
        XCTAssertTrue(engine.hasLoadedMedia, "Finished episode remains loaded for replay/seek")
        XCTAssertTrue(engine.isReady)
        XCTAssertEqual(engine.loadedURL, streamURL)

        // Seek back to 1.0 s and replay the finished episode -> transparently reopens fresh stream and plays to EOF!
        var seekDone = false
        engine.seek(to: 1.0) { ok in seekDone = ok }
        engine.play(atRate: 1.0)

        try await waitUntil {
            seekDone && transport.requests.count == 2 && engine.transportStatus == .playing && sink.latestBoundaryTime != nil
        }
        XCTAssertEqual(readyCount, 1, "Reopening after EOF must not emit a duplicate onReady callback")
        XCTAssertEqual(engine.currentTime, 1.0, accuracy: 0.25)

        let secondBoundary = try XCTUnwrap(sink.latestBoundaryTime)
        sink.advanceClock(to: secondBoundary.seconds + 0.05)
        try await waitUntil { endedGenerations == [1, 1] }
        XCTAssertTrue(cacheFileNames().isEmpty, "Replayed stream temp cache file must also be deleted on EOF")
    }
}
