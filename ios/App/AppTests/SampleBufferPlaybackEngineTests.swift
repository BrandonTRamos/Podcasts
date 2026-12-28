import Accelerate
import AVFoundation
import CoreMedia
import Foundation
import Synchronization
import XCTest

/// Deterministic in-memory `SampleBufferSink` for testing the full `SampleBufferPlaybackEngine` end-to-end on macOS
/// without hardware audio output. Captures every enqueued `CMSampleBuffer`, rate/time/flush/format/rebuild call,
/// and supports advancing a synthetic render clock to trigger periodic ticks, pull callbacks, and exact EOF boundaries.
private final class FakeSampleBufferSink: SampleBufferSink, @unchecked Sendable {
    struct RateChange: Equatable {
        let rate: Float
        let time: CMTime
    }

    private struct PeriodicObserver {
        let id: UUID
        let interval: CMTime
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
    private var _pullCount = 0
    private var periodicObservers: [PeriodicObserver] = []
    private var boundaryObservers: [BoundaryObserver] = []

    private var _preparedFormats: [PCMFormat] = []
    private var _enqueuedBuffers: [CMSampleBuffer] = []
    private var _rateChanges: [RateChange] = []
    private var _flushCount: Int = 0
    private var _rebuildCount: Int = 0

    var preparedFormats: [PCMFormat] { lock.withLock { _preparedFormats } }
    var rateChanges: [RateChange] { lock.withLock { _rateChanges } }
    var flushCount: Int { lock.withLock { _flushCount } }
    var rebuildCount: Int { lock.withLock { _rebuildCount } }

    var currentTime: CMTime { lock.withLock { _currentTime } }
    var rate: Float { lock.withLock { _rate } }
    var isReadyForMoreMediaData: Bool {
        get { lock.withLock { _isReadyForMoreMediaData } }
        set { lock.withLock { _isReadyForMoreMediaData = newValue } }
    }
    /// How many times the engine has been asked for more audio.
    var pullCount: Int { lock.withLock { _pullCount } }
    var status: SampleBufferSinkStatus { lock.withLock { _status } }
    var error: Error? { lock.withLock { _error } }

    var onAutomaticFlush: (@Sendable (CMTime) -> Void)? {
        get { lock.withLock { _onAutomaticFlush } }
        set { lock.withLock { _onAutomaticFlush = newValue } }
    }

    var onFailure: (@Sendable (Error?) -> Void)? {
        get { lock.withLock { _onFailure } }
        set { lock.withLock { _onFailure = newValue } }
    }

    func prepare(for format: PCMFormat) {
        lock.withLock {
            _preparedFormats.append(format)
        }
    }

    func enqueue(_ sampleBuffer: CMSampleBuffer) {
        lock.withLock {
            _enqueuedBuffers.append(sampleBuffer)
        }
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
                self._pullCount += 1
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
            _rateChanges.append(RateChange(rate: rate, time: time))
        }
    }

    func addPeriodicTimeObserver(
        forInterval interval: CMTime,
        queue: DispatchQueue,
        using block: @escaping @Sendable (CMTime) -> Void
    ) -> Any {
        let id = UUID()
        lock.withLock {
            periodicObservers.append(PeriodicObserver(id: id, interval: interval, queue: queue, block: block))
        }
        return id
    }

    func addBoundaryTimeObserver(
        forTime time: CMTime,
        queue: DispatchQueue,
        using block: @escaping @Sendable () -> Void
    ) -> Any {
        let id = UUID()
        lock.withLock {
            boundaryObservers.append(BoundaryObserver(id: id, time: time, queue: queue, block: block))
        }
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
            _rebuildCount += 1
            _rate = 0
            _currentTime = .zero
            _status = .rendering
            _error = nil
            _enqueuedBuffers.removeAll()
            periodicObservers.removeAll()
            boundaryObservers.removeAll()
            pullQueue = nil
            pullBlock = nil
        }
    }

    // MARK: - Test drivers

    /// Finish renderer callbacks and queued commands before allowing main-actor delivery.
    func drainRendererQueue() {
        let queue = lock.withLock { periodicObservers.first?.queue }
        queue?.sync {}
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

    /// Advances the synthetic render clock to `renderSeconds`, triggers pull callbacks (simulating buffer drain),
    /// fires periodic observers, and fires any crossed boundary observers.
    func advanceClock(to renderSeconds: Double, timescale: CMTimeScale = 44_100, tick: Bool = true) {
        advanceClock(to: CMTime(seconds: renderSeconds, preferredTimescale: timescale), tick: tick)
    }

    func advanceClock(to target: CMTime, tick: Bool = true) {
        let (periodic, boundaries, pull): ([PeriodicObserver], [BoundaryObserver], (DispatchQueue, @Sendable () -> Void)?) = lock.withLock {
            _currentTime = target
            var crossed: [BoundaryObserver] = []
            for idx in boundaryObservers.indices {
                if !boundaryObservers[idx].fired && CMTimeCompare(target, boundaryObservers[idx].time) >= 0 {
                    boundaryObservers[idx].fired = true
                    crossed.append(boundaryObservers[idx])
                }
            }
            var pullPair: (DispatchQueue, @Sendable () -> Void)? = nil
            if let q = pullQueue, let b = pullBlock {
                pullPair = (q, b)
            }
            return (periodicObservers, crossed, pullPair)
        }
        for obs in periodic where tick {
            obs.queue.async { obs.block(target) }
        }
        if let (q, b) = pull {
            q.async { b() }
        }
        for obs in boundaries {
            obs.queue.async { obs.block() }
        }
    }

    func simulateAutomaticFlush(at renderSeconds: Double, timescale: CMTimeScale = 48_000) {
        let flushTime = CMTime(seconds: renderSeconds, preferredTimescale: timescale)
        let handler = lock.withLock { () -> (@Sendable (CMTime) -> Void)? in
            _enqueuedBuffers.removeAll()
            return _onAutomaticFlush
        }
        handler?(flushTime)
    }

    func simulateFailure(_ error: Error) {
        let handler = lock.withLock { () -> (@Sendable (Error?) -> Void)? in
            _status = .failed
            _error = error
            return _onFailure
        }
        handler?(error)
    }
}

/// Apple's own renderer, counting how often it asks the engine for more audio.
private final class CountingLiveSink: SampleBufferSink, @unchecked Sendable {
    private let live = AVSampleBufferSink()
    private let pulls = Atomic<Int>(0)
    private let enqueued = Atomic<Int>(0)
    var pullCount: Int { pulls.load(ordering: .relaxed) }
    var enqueuedCount: Int { enqueued.load(ordering: .relaxed) }

    var currentTime: CMTime { live.currentTime }
    var rate: Float { live.rate }
    var isReadyForMoreMediaData: Bool { live.isReadyForMoreMediaData }
    var status: SampleBufferSinkStatus { live.status }
    var error: Error? { live.error }
    var onAutomaticFlush: (@Sendable (CMTime) -> Void)? {
        get { live.onAutomaticFlush }
        set { live.onAutomaticFlush = newValue }
    }
    var onFailure: (@Sendable (Error?) -> Void)? {
        get { live.onFailure }
        set { live.onFailure = newValue }
    }

    func prepare(for format: PCMFormat) { live.prepare(for: format) }
    func enqueue(_ sampleBuffer: CMSampleBuffer) {
        enqueued.wrappingAdd(1, ordering: .relaxed)
        live.enqueue(sampleBuffer)
    }
    func requestMediaDataWhenReady(on queue: DispatchQueue, using block: @escaping @Sendable () -> Void) {
        live.requestMediaDataWhenReady(on: queue) { [weak self] in
            self?.pulls.wrappingAdd(1, ordering: .relaxed)
            block()
        }
    }
    func stopRequestingMediaData() { live.stopRequestingMediaData() }
    func flush() { live.flush() }
    func setRate(_ rate: Float, time: CMTime) { live.setRate(rate, time: time) }
    func addPeriodicTimeObserver(
        forInterval interval: CMTime, queue: DispatchQueue, using block: @escaping @Sendable (CMTime) -> Void
    ) -> Any {
        live.addPeriodicTimeObserver(forInterval: interval, queue: queue, using: block)
    }
    func addBoundaryTimeObserver(
        forTime time: CMTime, queue: DispatchQueue, using block: @escaping @Sendable () -> Void
    ) -> Any {
        live.addBoundaryTimeObserver(forTime: time, queue: queue, using: block)
    }
    func removeTimeObserver(_ token: Any) { live.removeTimeObserver(token) }
    func rebuild() { live.rebuild() }
}

/// The fixture can deliver a missing range independently of the decode queue.
private final class InterruptedRangeSource: PCMAudioSource, @unchecked Sendable {
    private let pcm: PCMFormat
    private let allowSeek: Bool
    private var frame = 0
    private let lock = NSLock()
    private var available: Int
    private var waited = false
    var requestedMissingRange: Bool { lock.withLock { waited } }
    private var notify: (() -> Void)?
    private let samples: [Float]

    init(samples: [Float] = Array(repeating: 0.25, count: 3 * 48_000), available: Int = 48_000,
         channels: UInt32 = 1, allowSeek: Bool = true) {
        pcm = PCMFormat(sampleRate: 48_000, channelCount: channels)
        self.allowSeek = allowSeek
        self.samples = samples
        self.available = available
    }
    func deliver() {
        let wake = lock.withLock {
            available = samples.count
            return notify
        }
        wake?()
    }
    var format: PCMFormat? { pcm }
    var duration: Double? { Double(samples.count) / pcm.sampleRate }
    var isReady: Bool { true }
    var onDataAvailable: (() -> Void)? {
        get { lock.withLock { notify } }
        set { lock.withLock { notify = newValue } }
    }
    var onDurationUpdated: ((Double) -> Void)?
    var onNetworkError: ((Failure) -> Void)?

    func open(at seconds: Double) -> PCMSourceOpenResult {
        frame = Int((seconds * pcm.sampleRate).rounded())
        return .ready(format: pcm, duration: duration, actualStartSeconds: seconds)
    }

    func seek(to seconds: Double) -> PCMSourceSeekResult {
        guard allowSeek else { return .fallback(.unsupportedRangeSeek) }
        frame = Int((seconds * pcm.sampleRate).rounded())
        return .ready(actualSeconds: seconds)
    }

    func read(maxFrames: Int) -> PCMSourceReadResult {
        if frame >= samples.count { return .eof }
        let count = min(maxFrames, lock.withLock { available } - frame)
        guard count > 0 else {
            lock.withLock { waited = true }
            return .waiting
        }
        defer { frame += count }
        let audio = Array(samples[frame..<(frame + count)])
        return .frames(PCMChunk(channels: Array(repeating: audio, count: Int(pcm.channelCount)),
                                mediaStartFrame: Int64(frame), format: pcm))
    }

    func bufferedSeconds(from mediaSeconds: Double) -> Double? {
        max(Double(lock.withLock { available }) / pcm.sampleRate - mediaSeconds, 0)
    }
    func close() {}
}

@MainActor
final class SampleBufferPlaybackEngineTests: XCTestCase {
    private func waitUntil(
        timeout: TimeInterval = 3.0,
        condition: @escaping @MainActor () -> Bool
    ) async throws {
        let deadline = Date().addingTimeInterval(timeout)
        while !condition() {
            if Date() >= deadline {
                XCTFail("Timed out waiting for condition")
                return
            }
            try await Task.sleep(nanoseconds: 15_000_000)
        }
    }

    private func rmsDb(_ samples: [Float]) -> Double {
        guard !samples.isEmpty else { return -.infinity }
        var rms: Float = 0
        vDSP_rmsqv(samples, 1, &rms, vDSP_Length(samples.count))
        return 20.0 * log10(max(Double(rms), 1e-12))
    }

    func testPreparedSpeechAndSilenceAtEveryEffectCombinationAndRate() async throws {
        // Each ad starts 12.5 ms into an analysis window. Preserve the whole syllable before it.
        let url = try SyntheticAudioFixtures.writeCAF(segments: [
            (0.3125, -30, 2000), (0.5, -10, 300), (0.4, -30, 1100), (1, nil, 0),
            (0.3125, -30, 1500), (0.5, -10, 300), (0.4, -30, 800)
        ])
        defer { try? FileManager.default.removeItem(at: url) }
        let manifest = PreparedManifest(version: 1, recordingId: "speech", digest: String(repeating: "a", count: 64),
            objectVersion: "v1", size: 1, format: "WAV", durationSeconds: 3.425, analysisVersion: "fixture",
            intervals: [.init(start: 0.3125, end: 0.8125), .init(start: 2.525, end: 3.025)])
        let source = PlaybackEngineSource(url: url, isCopy: true, manifest: manifest)
        let file = LocalFilePCMSource(url: url)
        _ = file.open(at: 0)
        var original = [Float]()
        while case .frames(let chunk) = file.read(maxFrames: 4096) { original += chunk.channels[0] }
        file.close()
        guard original.count == 164_400 else { return XCTFail("Incomplete fixture") }

        for rate: Float in [1, 1.5, 3] {
            for smart in [true, false] {
                let silence = smart ? Int(rate * 9600) + 960 : 48_000
                let saved = 48_000 - silence
                var expected = Array(original[..<15_000])
                expected += original[39_000..<58_200]
                expected += original[(58_200 + saved)..<121_200]
                expected += original[145_200...]
                for boost in [false, true] {
                    let sink = FakeSampleBufferSink()
                    let engine = SampleBufferPlaybackEngine(sink: sink, targetBufferDepthSeconds: 10)
                    defer { engine.unload() }
                    var skips = [PreparedManifest.Interval]()
                    engine.callbacks.onAdSkipped = { _, interval in skips.append(interval) }
                    engine.setBaseSpeed(rate)
                    engine.setAudioEffects(.init(voiceBoost: boost, smartSpeed: smart, automaticAdSkipping: true))
                    engine.load(source: source, at: 0, generation: 1)
                    try await waitUntil { engine.isReady }
                    engine.play(atRate: rate)
                    try await waitUntil { sink.rate == rate }
                    let output = try XCTUnwrap(sink.snapshotEnqueuedChannels().first)
                    guard output.count == expected.count else {
                        return XCTFail("Expected \(expected.count) frames, got \(output.count) at \(rate)× smart=\(smart)")
                    }
                    var next: Int64 = 0
                    for buffer in sink.snapshotEnqueuedBuffers() {
                        XCTAssertEqual(CMSampleBufferGetPresentationTimeStamp(buffer), CMTime(value: next, timescale: 48_000))
                        next += Int64(CMSampleBufferGetNumSamples(buffer))
                    }
                    if boost {
                        for edge in [15_000, 49_200 + silence] {
                            for start in stride(from: edge - 480, to: edge + 480, by: 240) {
                                XCTAssertGreaterThan(rmsDb(Array(output[start..<(start + 240)])), -40,
                                                     "No 5 ms gap across a prepared transition")
                            }
                        }
                        XCTAssertGreaterThan(rmsDb(Array(output[7200..<14400])), -27)
                        assertTones(output, starts: [0, 15_000, 34_200 + silence, 49_200 + silence],
                                    frequencies: [2000, 1100, 1500, 800])
                    } else {
                        XCTAssertTrue(output == expected, "Every retained sample must survive exactly once")
                    }
                    // A round trip through seconds can truncate frame 14,999 to 14,998.
                    sink.advanceClock(to: CMTime(value: 14_999, timescale: 48_000))
                    XCTAssertEqual(engine.currentTime, 14_999.0 / 48_000, accuracy: 1e-7)
                    XCTAssertTrue(skips.isEmpty)
                    sink.advanceClock(to: CMTime(value: 15_000, timescale: 48_000), tick: false)
                    try await waitUntil { skips.count == 1 }
                    XCTAssertEqual(engine.currentTime, 0.8125, accuracy: 1e-7)
                    sink.advanceClock(to: CMTime(value: Int64(54_000 + silence), timescale: 48_000))
                    try await waitUntil { skips.count == 2 }
                    XCTAssertEqual(skips, manifest.intervals)
                    XCTAssertEqual(engine.currentTime, 3.125, accuracy: 1e-7)
                    let summary = try XCTUnwrap(engine.takeStretchSummary(at: Date()))
                    XCTAssertEqual(summary.trimmedSeconds, Double(saved) / 48_000, accuracy: 1e-7)
                    XCTAssertEqual(summary.cuts, smart ? 1 : 0)
                }
            }
        }
    }

    private func assertTones(_ output: [Float], starts: [Int], frequencies: [Int]) {
        // Voice Boost changes amplitude and phase. Count rising crossings over 200 ms of each tone.
        for (start, hz) in zip(starts, frequencies) {
            let tone = output[(start + 2400)..<(start + 12_000)]
            let cycles = zip(tone, tone.dropFirst()).filter { $0 <= 0 && $1 > 0 }.count
            XCTAssertEqual(Double(cycles), Double(hz) / 5, accuracy: 2)
        }
    }

    func testChangesBeforeAndAfterTheBoundaryRebuildOnlyUnplayedAudio() async throws {
        let url = try SyntheticAudioFixtures.writeCAF(segments: [
            (0.3125, -30, 2000), (0.5, -10, 300), (0.4, -30, 1100), (1, nil, 0), (0.4, -30, 800)
        ])
        defer { try? FileManager.default.removeItem(at: url) }
        let manifest = PreparedManifest(version: 1, recordingId: "live", digest: String(repeating: "a", count: 64),
            objectVersion: "v1", size: 1, format: "WAV", durationSeconds: 2.6125, analysisVersion: "fixture",
            intervals: [.init(start: 0.3125, end: 0.8125)])
        let source = PlaybackEngineSource(url: url, isCopy: true, manifest: manifest)
        let sink = FakeSampleBufferSink()
        let engine = SampleBufferPlaybackEngine(sink: sink, targetBufferDepthSeconds: 10)
        defer { engine.unload() }
        var skips = [PreparedManifest.Interval]()
        engine.callbacks.onAdSkipped = { _, interval in skips.append(interval) }
        engine.setAudioEffects(.init(smartSpeed: true, automaticAdSkipping: true))
        engine.load(source: source, at: 0, generation: 1)
        engine.play(atRate: 1)
        try await waitUntil { sink.rate == 1 && engine.isReady }
        sink.advanceClock(to: 0.3, timescale: 48_000)
        engine.setBaseSpeed(3)
        try await waitUntil { sink.rate == 3 }
        XCTAssertEqual(engine.currentTime, 0.3, accuracy: 1e-7)
        // Last 600 speech frames, two more tones and 620 ms retained silence.
        XCTAssertEqual(sink.totalEnqueuedFrames, 68_760)
        engine.setAudioEffects(.init(smartSpeed: false, automaticAdSkipping: true))
        try await waitUntil { sink.totalEnqueuedFrames == 87_000 && sink.rate == 3 }
        engine.setAudioEffects(.init(voiceBoost: true, smartSpeed: true, automaticAdSkipping: true))
        try await waitUntil { sink.totalEnqueuedFrames == 68_760 && sink.rate == 3 }
        XCTAssertTrue(skips.isEmpty)
        let output = try XCTUnwrap(sink.snapshotEnqueuedChannels().first)
        guard output.count == 68_760 else { return XCTFail("Stale audio after toggles") }
        assertTones(output, starts: [600, 49_560], frequencies: [1100, 800])
        sink.advanceClock(to: 0.1125, timescale: 48_000)
        // The renderer crossed the cut but the main actor has not received it yet.
        engine.setAudioEffects(.init(smartSpeed: true, automaticAdSkipping: true))
        sink.drainRendererQueue()
        XCTAssertEqual(sink.totalEnqueuedFrames, 63_360)
        XCTAssertEqual(sink.rate, 3)
        XCTAssertEqual(engine.currentTime, 0.9125, accuracy: 1e-7)
        try await waitUntil { skips == manifest.intervals }
        sink.advanceClock(to: 1.12, timescale: 48_000)
        XCTAssertEqual(engine.currentTime, 2.4125, accuracy: 1e-7)
        XCTAssertEqual(skips, manifest.intervals)
        let summary = try XCTUnwrap(engine.takeStretchSummary(at: Date()))
        XCTAssertEqual(summary.cuts, 1)
        XCTAssertEqual(summary.trimmedSeconds, 0.38, accuracy: 1e-7)
    }

    func testHandoffDropsPendingCutsAndReturnsAtTheExactSourcePosition() async throws {
        let url = try SyntheticAudioFixtures.writeCAF(segments: [(0.5, -18, 600), (0.5, -18, 300), (0.5, -18, 900)])
        defer { try? FileManager.default.removeItem(at: url) }
        let manifest = PreparedManifest(version: 1, recordingId: "switch", digest: String(repeating: "a", count: 64),
            objectVersion: "v1", size: 1, format: "WAV", durationSeconds: 1.5, analysisVersion: "fixture",
            intervals: [.init(start: 0.5, end: 1)])
        let source = PlaybackEngineSource(url: url, isCopy: true, manifest: manifest)
        let sink = FakeSampleBufferSink()
        let custom = SampleBufferPlaybackEngine(sink: sink, targetBufferDepthSeconds: 10)
        let standard = StubStandardEngine()
        let coordinator = DualEngineCoordinator(standardEngine: standard, makeCustomEngine: { custom },
                                                customEngineAvailability: { _ in .supported })
        defer { coordinator.unload() }
        var skips = [PreparedManifest.Interval]()
        coordinator.callbacks.onAdSkipped = { _, interval in skips.append(interval) }
        coordinator.setAudioEffects(.init(smartSpeed: true, automaticAdSkipping: true))
        coordinator.setBaseSpeed(3)
        coordinator.load(source: source, at: 0)
        coordinator.play(atRate: 3)
        try await waitUntil { sink.rate == 3 && sink.totalEnqueuedFrames == 48_000 }
        sink.advanceClock(to: 0.49)
        coordinator.setAudioEffects(.init(voiceBoost: true))
        XCTAssertEqual(coordinator.activeKind, .standard)
        XCTAssertEqual(standard.currentTime, 0.49, accuracy: 1e-7)
        sink.advanceClock(to: 1)
        try await waitUntil { sink.rate == 0 && sink.totalEnqueuedFrames == 0 }
        standard.currentTime = 1.125
        coordinator.setAudioEffects(.init(automaticAdSkipping: true))
        try await waitUntil { coordinator.isReady && sink.totalEnqueuedFrames == 18_000 }
        XCTAssertEqual(coordinator.currentTime, 1.125, accuracy: 1e-7)
        coordinator.play(atRate: 3)
        try await waitUntil { sink.rate == 3 }
        let tail = try XCTUnwrap(sink.snapshotEnqueuedChannels().first)
        guard tail.count == 18_000 else { return XCTFail("Unexpected speech length after handoff") }
        assertTones(tail, starts: [0], frequencies: [900])
        XCTAssertTrue(skips.isEmpty)
    }

    func testPlayAfterPausedPreparedTimeoutPrefetchesOnceWithoutSeeking() async throws {
        let bytes = try SyntheticAudioFixtures.cbr96kMP3Data()
        let size = Int64(bytes.count)
        let manifest = PreparedManifest(version: 1, recordingId: "fixture", digest: String(repeating: "a", count: 64),
            objectVersion: "v1", size: size, format: "MP3", durationSeconds: 96_549.0 / 16_000,
            analysisVersion: "fixture", intervals: [.init(start: 3.5, end: 4.5)])
        let grant = PreparedGrant(manifest: manifest, url: try XCTUnwrap(URL(string: "https://example.invalid/")),
                                  expiresAt: Date().timeIntervalSince1970 + 60)
        let stream = PreparedStream(grant: grant, send: { _ in throw URLError(.unsupportedURL) },
                                    renew: { _ in throw URLError(.unsupportedURL) })
        let transport = ScriptedHTTPByteTransport()
        let sink = FakeSampleBufferSink()
        let engine = SampleBufferPlaybackEngine(sink: sink, sourceFactory: { source in
            StreamingPCMSource(url: stream.cacheURL, transport: transport, manifest: source.manifest)
        })
        defer { engine.unload() }
        engine.setAudioEffects(.init(automaticAdSkipping: true))
        engine.load(source: .init(prepared: stream), at: 0, generation: 1)
        try await waitUntil { !transport.tasks.isEmpty }
        let initial = try XCTUnwrap(transport.tasks.first)
        initial.sendResponse(.init(statusCode: 200, finalURL: stream.cacheURL, contentLength: size,
                                   acceptsRanges: true, contentType: "audio/mpeg"))
        initial.sendData(bytes.prefix(40_000))
        try await waitUntil { engine.isReady }
        engine.play(atRate: 1)
        try await waitUntil { sink.rate == 1 }
        engine.pause()
        try await waitUntil { sink.rate == 0 }
        initial.finish(error: URLError(.timedOut))
        sink.drainRendererQueue()
        XCTAssertEqual(transport.requests.count, 1)
        let frames = sink.totalEnqueuedFrames
        engine.play(atRate: 1)
        try await waitUntil { sink.rate == 1 }
        sink.drainRendererQueue()
        XCTAssertEqual(sink.totalEnqueuedFrames, frames)
        XCTAssertEqual(transport.requests.last?.byteRange, .init(start: 40_000, end: nil))
        transport.tasks.last?.finish(error: URLError(.timedOut))
        engine.play(atRate: 1)
        sink.drainRendererQueue()
        XCTAssertEqual(transport.requests.count, 2, "Redundant Play retried the same failed transfer")
        engine.pause()
        try await waitUntil { sink.rate == 0 }
        engine.play(atRate: 1)
        try await waitUntil { sink.rate == 1 }
        sink.drainRendererQueue()
        XCTAssertEqual(transport.requests.count, 3, "A deliberate resume did not restart the failed prefetch")
        XCTAssertEqual(transport.requests.last?.byteRange, .init(start: 40_000, end: nil))
    }

    private func preparedStream(duration: Double, intervals: [PreparedManifest.Interval], version: String = "astra-6.3-v7") throws -> PreparedStream {
        let manifest = PreparedManifest(version: 1, recordingId: "fixture", digest: String(repeating: "a", count: 64),
            objectVersion: "v1", size: Int64(duration * 20_000), format: "MP3", durationSeconds: duration,
            analysisVersion: version, intervals: intervals)
        let grant = PreparedGrant(manifest: manifest, url: try XCTUnwrap(URL(string: "https://example.invalid/")),
                                  expiresAt: Date().timeIntervalSince1970 + 60)
        return PreparedStream(grant: grant, send: { _ in throw URLError(.unsupportedURL) },
                              renew: { _ in throw URLError(.unsupportedURL) })
    }

    func testPlayingIntoLongGroupSurvivesTwoListeningSecondsOfRangeDelay() async throws {
        let rate = 48_000
        var samples = [Float](repeating: 0.25, count: 112 * rate)
        samples.replaceSubrange(0..<(8 * rate), with: repeatElement(0.125, count: 8 * rate))
        samples.replaceSubrange((108 * rate)..., with: repeatElement(-0.5, count: 4 * rate))
        let source = InterruptedRangeSource(samples: samples, available: 90 * rate, allowSeek: false)
        let stream = try preparedStream(duration: 112, intervals: [
            .init(start: 8, end: 55), .init(start: 56, end: 108)
        ], version: "astra-6.3-v6")
        let sink = FakeSampleBufferSink()
        let engine = SampleBufferPlaybackEngine(sink: sink, sourceFactory: { _ in source })
        defer { engine.unload() }
        var cuts = [PreparedManifest.Interval]()
        engine.callbacks.onAdSkipped = { _, interval in cuts.append(interval) }
        engine.callbacks.onStalled = { _, _ in XCTFail("Stalled during the range delay") }
        engine.setAudioEffects(.init(automaticAdSkipping: true))
        engine.load(source: .init(prepared: stream), at: 0, generation: 1)
        try await waitUntil { engine.isReady }
        engine.play(atRate: 1)
        try await waitUntil { sink.rate == 1 }
        for second in 1...5 {
            sink.advanceClock(to: Double(second))
            sink.drainRendererQueue()
        }
        try await waitUntil { source.requestedMissingRange }
        XCTAssertEqual(sink.totalEnqueuedFrames, 8 * rate)
        sink.advanceClock(to: 7)
        sink.drainRendererQueue()
        source.deliver()
        try await waitUntil { sink.totalEnqueuedFrames > 8 * rate }
        XCTAssertTrue(cuts.isEmpty)
        sink.advanceClock(to: 8)
        try await waitUntil { cuts.count == 1 }
        XCTAssertEqual(cuts, [.init(start: 8, end: 108)])
        let rendered = try XCTUnwrap(sink.snapshotEnqueuedChannels().first)
        XCTAssertTrue(rendered.prefix(8 * rate).allSatisfy { $0 == 0.125 })
        XCTAssertTrue(rendered.dropFirst(8 * rate).allSatisfy { $0 == -0.5 })
    }

    func testLongPreparedStreamRetainsExactUndoAcrossARefillAndRateChange() async throws {
        let rate = 48_000
        let start = rate, end = 7_430_400 // 153.8 seconds after the first marker.
        var samples = [Float](repeating: 0.25, count: end + 10 * rate)
        samples.replaceSubrange(0..<start, with: repeatElement(0.125, count: start))
        samples.replaceSubrange(end..., with: repeatElement(-0.5, count: 10 * rate))
        let source = InterruptedRangeSource(samples: samples, available: 141 * rate, channels: 2, allowSeek: false)
        let stream = try preparedStream(duration: 164.8, intervals: [
            .init(start: 1, end: 90.9), .init(start: 91.7, end: 122.6), .init(start: 123.7, end: 154.8)
        ], version: "astra-6.3-v6")
        let sink = FakeSampleBufferSink()
        let engine = SampleBufferPlaybackEngine(sink: sink, sourceFactory: { _ in source })
        defer { engine.unload() }
        var cuts = [PreparedManifest.Interval]()
        engine.callbacks.onAdSkipped = { _, interval in cuts.append(interval) }
        engine.callbacks.onFallbackToStandard = { _, _, _ in XCTFail("Lost the exact stream position") }
        engine.setAudioEffects(.init(automaticAdSkipping: true))
        engine.load(source: .init(prepared: stream), at: 0, generation: 1)
        try await waitUntil { engine.isReady && source.requestedMissingRange && sink.totalEnqueuedFrames == rate }
        source.deliver()
        try await waitUntil { sink.totalEnqueuedFrames > rate }
        engine.setBaseSpeed(3)
        try await waitUntil { sink.totalEnqueuedFrames >= 3 * rate }
        engine.play(atRate: 3)
        try await waitUntil { sink.rate == 3 }
        let rendered = sink.snapshotEnqueuedChannels()
        XCTAssertEqual(rendered.count, 2)
        for channel in rendered {
            XCTAssertTrue(channel.prefix(rate).allSatisfy { $0 == 0.125 })
            XCTAssertTrue(channel.dropFirst(rate).allSatisfy { $0 == -0.5 })
        }
        sink.advanceClock(to: 1.1)
        try await waitUntil { cuts.count == 1 }
        XCTAssertEqual(cuts, [.init(start: 1, end: 154.8)])
        sink.advanceClock(to: 1.2)
        sink.drainRendererQueue()
        engine.setAudioEffects(.init(automaticAdSkipping: true, manualPosition: 1))
        var arrived = false
        engine.seek(to: 1) { arrived = $0 }
        try await waitUntil { arrived && sink.totalEnqueuedFrames > rate }
        let replay = try XCTUnwrap(sink.snapshotEnqueuedChannels().first)
        XCTAssertTrue(replay.allSatisfy { $0 == 0.25 })
        XCTAssertEqual(cuts.count, 1)
    }

    func testResumeInOpeningBreakPreparesTheNextCutAcrossATrimmedPauseBeforeStarting() async throws {
        // A two-second gap becomes 350 ms of rendered audio, barely 304 ms at 1.15×.
        // Deliver the second ad across multiple decode pumps, with speech on both sides.
        var samples = [Float](repeating: 0.5, count: 29 * 48_000)
        samples.replaceSubrange(48_000..<139_200, with: repeatElement(0, count: 91_200))
        // Exercise both an automatic resume and a start at the previous cut's exact end.
        for start in [0.5, 1.0] {
            let source = InterruptedRangeSource(samples: samples, available: 4 * 48_000)
            let stream = try preparedStream(duration: 29, intervals: [.init(start: 0, end: 1), .init(start: 3, end: 28)])
            let sink = FakeSampleBufferSink()
            let engine = SampleBufferPlaybackEngine(sink: sink, sourceFactory: { _ in source })
            defer { engine.unload() }
            var skips = [PreparedManifest.Interval]()
            engine.callbacks.onAdSkipped = { _, interval in skips.append(interval) }
            engine.setAudioEffects(.init(voiceBoost: true, smartSpeed: true, automaticAdSkipping: true))
            engine.setBaseSpeed(1.15)
            engine.load(source: .init(prepared: stream), at: start, generation: 1)
            try await waitUntil { engine.isReady }
            engine.play(atRate: 1.15)
            sink.drainRendererQueue()
            XCTAssertTrue(sink.rateChanges.allSatisfy { $0.rate == 0 })
            XCTAssertEqual(engine.currentTime, start)
            XCTAssertTrue(skips.isEmpty)
            source.deliver()
            let first: [PreparedManifest.Interval] = start < 1 ? [.init(start: 0.5, end: 1)] : []
            try await waitUntil { sink.rate == 1.15 && skips.count == first.count }
            XCTAssertEqual(skips, first)
            XCTAssertEqual(sink.totalEnqueuedFrames, 64_800)
            sink.advanceClock(to: 0.36)
            try await waitUntil { skips.count == first.count + 1 }
            XCTAssertEqual(skips.last, .init(start: 3, end: 28))
            XCTAssertEqual(engine.currentTime, 28.01, accuracy: 0.0001)
        }
    }

    func testOpeningTimeoutStartsPlaybackAndPauseInsideTheMissedBreakRearmsOnlyAutomaticEntry() async throws {
        let source = InterruptedRangeSource(available: 86_400)
        let stream = try preparedStream(duration: 3, intervals: [
            .init(start: 0, end: 0.2), .init(start: 0.4, end: 1), .init(start: 1.2, end: 2.5)
        ])
        let sink = FakeSampleBufferSink()
        let engine = SampleBufferPlaybackEngine(sink: sink, sourceFactory: { _ in source })
        defer { engine.unload() }
        var skips = [PreparedManifest.Interval]()
        engine.callbacks.onAdSkipped = { _, interval in skips.append(interval) }
        engine.setAudioEffects(.init(automaticAdSkipping: true))
        engine.load(source: .init(prepared: stream), at: 0, generation: 1)
        try await waitUntil { engine.isReady }
        engine.play(atRate: 1)
        sink.drainRendererQueue()
        XCTAssertTrue(sink.rateChanges.allSatisfy { $0.rate == 0 })
        XCTAssertEqual(sink.totalEnqueuedFrames, 19_200)
        // No range callback. The opening deadline must start the clock and replay the third break.
        try await waitUntil { sink.rate == 1 && skips.count == 1 }
        XCTAssertEqual(sink.totalEnqueuedFrames, 48_000)
        sink.advanceClock(to: 0.6)
        try await waitUntil { skips.count == 2 }
        XCTAssertEqual(engine.currentTime, 1.4, accuracy: 0.0001)
        engine.pause()
        sink.drainRendererQueue()
        source.deliver()
        sink.drainRendererQueue()
        engine.play(atRate: 1)
        try await waitUntil { sink.rate == 1 && skips.count == 3 }
        XCTAssertEqual(skips.last, .init(start: 1.4, end: 2.5))
        XCTAssertEqual(sink.totalEnqueuedFrames, 24_000)

        // Undo or a deliberate seek into that same interval must survive pause and resume.
        engine.setAudioEffects(.init(automaticAdSkipping: true, manualPosition: 1.4))
        var arrived = false
        engine.seek(to: 1.4) { arrived = $0 }
        try await waitUntil { arrived }
        engine.pause()
        engine.play(atRate: 1)
        sink.drainRendererQueue()
        XCTAssertEqual(sink.rate, 1)
        XCTAssertEqual(engine.currentTime, 1.4, accuracy: 0.0001)
        XCTAssertEqual(skips.count, 3)
    }

    func testStartingJustBeforeAnAdWaitsOnlyWithRoomToPrepareANearbyCut() async throws {
        for (start, depth, waits) in [(0.3, 1.2, true), (0.5, 0.25, false), (2, 1.2, false)] {
            let source = InterruptedRangeSource(available: 28_800)
            let stream = try preparedStream(duration: 3, intervals: [.init(start: start, end: 2.5)])
            let sink = FakeSampleBufferSink()
            let engine = SampleBufferPlaybackEngine(sink: sink, sourceFactory: { _ in source },
                                                    targetBufferDepthSeconds: depth)
            defer { engine.unload() }
            engine.setAudioEffects(.init(automaticAdSkipping: true))
            engine.load(source: .init(prepared: stream), at: 0, generation: 1)
            try await waitUntil { engine.isReady }
            engine.play(atRate: 1)
            sink.drainRendererQueue()
            XCTAssertEqual(sink.rate, waits ? 0 : 1)
            if waits {
                source.deliver()
                try await waitUntil { sink.rate == 1 }
                XCTAssertEqual(sink.totalEnqueuedFrames, 38_400)
                sink.advanceClock(to: 0.31)
                XCTAssertEqual(engine.currentTime, 2.51, accuracy: 0.0001)
            }
        }
    }

    func testMissingMidrollRangeWakesPlaybackBeforeSpeechRunsOutWithoutANetworkCallback() async throws {
        let stream = try preparedStream(duration: 3, intervals: [.init(start: 0.8, end: 2)])
        let sink = FakeSampleBufferSink()
        let engine = SampleBufferPlaybackEngine(sink: sink, sourceFactory: { _ in InterruptedRangeSource() })
        defer { engine.unload() }
        var logs = [String]()
        engine.callbacks.onLog = { what, _, fields in logs.append("\(what)\(fields.text)") }
        engine.callbacks.onAdSkipped = { _, _ in XCTFail("Skipped without post-break audio") }
        engine.setAudioEffects(.init(automaticAdSkipping: true))
        engine.setBaseSpeed(1.15)
        engine.load(source: .init(prepared: stream), at: 0, generation: 1)
        try await waitUntil { engine.isReady && !logs.isEmpty }
        XCTAssertEqual(sink.totalEnqueuedFrames, 38_400)
        XCTAssertEqual(logs, ["ad playback from=stream at=0.0 intervals=1 enabled=true exact=true reader=true manual=false"])
        engine.play(atRate: 1.15)
        try await waitUntil { sink.totalEnqueuedFrames == 48_000 && logs.count == 2 }
        XCTAssertEqual(logs.last, "ad retained start=0.8 end=2.0 why=deadline queued=0.70")
        XCTAssertEqual(sink.rate, 1.15)
        XCTAssertFalse(engine.isOutOfAudio)
    }

    func testLegacyDownloadRendersOneTransitionAtEveryRateAndEffectCombination() async throws {
        let url = try SyntheticAudioFixtures.writeCAF(segments: [
            (0.5, -24, 440), (0.5, -12, 1200), (0.8, -12, 1500), (0.5, -12, 1600),
            (1.1, -12, 1700), (0.6, -12, 1800), (0.5, -24, 880)
        ])
        defer { try? FileManager.default.removeItem(at: url) }
        let manifest = PreparedManifest(version: 1, recordingId: "copy", digest: String(repeating: "a", count: 64),
            objectVersion: "one", size: 1, format: "WAV", durationSeconds: 4.5, analysisVersion: "astra-6.3-v6",
            intervals: [.init(start: 0.5, end: 1), .init(start: 1.8, end: 2.3), .init(start: 3.4, end: 4)])
        for speed: Float in [0.5, 1, 1.5, 3] {
            for smart in [false, true] {
                for boost in [false, true] {
                    let sink = FakeSampleBufferSink()
                    let engine = SampleBufferPlaybackEngine(sink: sink, targetBufferDepthSeconds: 5)
                    defer { engine.unload() }
                    var cuts = [PreparedManifest.Interval]()
                    engine.callbacks.onAdSkipped = { _, interval in cuts.append(interval) }
                    engine.setAudioEffects(.init(voiceBoost: boost, smartSpeed: smart, automaticAdSkipping: true))
                    engine.setBaseSpeed(speed)
                    engine.load(source: .init(url: url, isCopy: true, manifest: manifest), at: 0, generation: 1)
                    try await waitUntil { sink.latestBoundaryTime?.seconds == 1 }
                    let rendered = try XCTUnwrap(sink.snapshotEnqueuedChannels().first)
                    guard rendered.count == 48_000 else { return XCTFail("Unexpected grouped duration") }
                    assertTones(rendered, starts: [0, 24_000], frequencies: [440, 880])
                    XCTAssertTrue(cuts.isEmpty)
                    engine.play(atRate: speed)
                    try await waitUntil { sink.rate == speed }
                    sink.advanceClock(to: 0.5)
                    try await waitUntil { cuts.count == 1 }
                    XCTAssertEqual(cuts, [.init(start: 0.5, end: 4)])
                    XCTAssertEqual(engine.currentTime, 4, accuracy: 0.0001)
                }
            }
        }
    }

    func testPreparedCopyRendersOnlySpeechAndReportsCutsAtPlaybackNotDuringPreroll() async throws {
        let url = try SyntheticAudioFixtures.writeCAF(segments:
            [120, 250, 300, 400, 550, 600].map { (0.5, -18, Double($0)) })
        defer { try? FileManager.default.removeItem(at: url) }
        let manifest = PreparedManifest(version: 1, recordingId: "local", digest: String(repeating: "a", count: 64),
            objectVersion: "v1", size: 1, format: "WAV", durationSeconds: 3, analysisVersion: "fixture",
            intervals: [.init(start: 0, end: 0.5), .init(start: 1, end: 1.50001),
                        .init(start: 1.50001, end: 2), .init(start: 2.5, end: 3)])
        let source = PlaybackEngineSource(url: url, isCopy: true, manifest: manifest)
        let sink = FakeSampleBufferSink()
        let engine = SampleBufferPlaybackEngine(sink: sink, targetBufferDepthSeconds: 10)
        defer { engine.unload() }
        var skips = [PreparedManifest.Interval]()
        var ends = [Int]()
        var plans = [String]()
        engine.callbacks.onLog = { what, _, details in
            if "\(what)" == "ad playback" { plans.append(details.text) }
        }
        engine.callbacks.onAdSkipped = { _, interval in skips.append(interval) }
        engine.callbacks.onEnded = { generation, _ in ends.append(generation) }
        engine.setAudioEffects(PlaybackEngineEffects(automaticAdSkipping: true))
        engine.load(source: source, at: 0, generation: 1)
        try await waitUntil { engine.isReady && sink.latestBoundaryTime != nil && !plans.isEmpty }
        XCTAssertEqual(plans, [" from=stored at=0.0 intervals=4 enabled=true exact=true reader=true manual=false"])
        let file = try AVAudioFile(forReading: url)
        let buffer = try XCTUnwrap(AVAudioPCMBuffer(pcmFormat: file.processingFormat, frameCapacity: 144_000))
        try file.read(into: buffer)
        let samples = UnsafeBufferPointer(start: try XCTUnwrap(buffer.floatChannelData)[0], count: Int(buffer.frameLength))
        let speech = Array(samples[24_000..<48_000]) + Array(samples[96_000..<120_000])
        XCTAssertTrue(sink.snapshotEnqueuedChannels().first == speech)
        XCTAssertTrue(skips.isEmpty)
        XCTAssertEqual(engine.currentTime, 0)
        engine.play(atRate: 1)
        try await waitUntil { skips.count == 1 }
        XCTAssertEqual(skips.first, .init(start: 0, end: 0.5))
        sink.advanceClock(to: 0.75, tick: false)
        try await waitUntil { skips.count == 2 }
        XCTAssertEqual(skips.last, .init(start: 1, end: 2))
        XCTAssertEqual(engine.currentTime, 2.25, accuracy: 0.0001)
        sink.advanceClock(to: 1)
        try await waitUntil { ends == [1] }
        XCTAssertEqual(skips.last, .init(start: 2.5, end: 3))
        XCTAssertEqual(engine.currentTime, 3)
        XCTAssertEqual(engine.takeStretchSummary(at: Date())?.cuts ?? 0, 0)

        engine.load(source: source, at: 1.25, generation: 2)
        try await waitUntil { engine.isReady && sink.latestBoundaryTime != nil }
        XCTAssertEqual(engine.currentTime, 1.25)
        XCTAssertTrue(sink.snapshotEnqueuedChannels().first == Array(speech.suffix(24_000)))
        // Change rate while paused partway through a prepared break. Only
        // the unplayed portion may be reported when playback really starts.
        engine.setBaseSpeed(1.5)
        engine.setAudioEffects(.init(voiceBoost: true, smartSpeed: true, automaticAdSkipping: true))
        sink.drainRendererQueue()
        XCTAssertEqual(engine.currentTime, 1.25)
        XCTAssertEqual(skips.count, 3)
        XCTAssertEqual(sink.rate, 0)
        engine.play(atRate: 3)
        try await waitUntil { skips.count == 4 && sink.rate == 3 }
        XCTAssertEqual(skips.last, .init(start: 1.25, end: 2))
    }

    func testManualEntryPlaysTheJoinedBreakAndRewindingBeforeItRearmsTheCut() async throws {
        let url = try SyntheticAudioFixtures.writeCAF(segments: [(3, -18, 440)])
        defer { try? FileManager.default.removeItem(at: url) }
        let manifest = PreparedManifest(version: 1, recordingId: "local", digest: String(repeating: "a", count: 64),
            objectVersion: "v1", size: 1, format: "WAV", durationSeconds: 3, analysisVersion: "fixture",
            intervals: [.init(start: 1, end: 1.5), .init(start: 1.5, end: 2), .init(start: 2.5, end: 3)])
        let sink = FakeSampleBufferSink()
        let engine = SampleBufferPlaybackEngine(sink: sink, targetBufferDepthSeconds: 10)
        defer { engine.unload() }
        engine.setAudioEffects(PlaybackEngineEffects(automaticAdSkipping: true, manualPosition: 1.25))
        engine.load(source: PlaybackEngineSource(url: url, isCopy: true, manifest: manifest), at: 1.25, generation: 1)
        try await waitUntil { engine.isReady && sink.latestBoundaryTime != nil }
        XCTAssertEqual(sink.totalEnqueuedFrames, 60_000) // Through 2.5, including both adjacent spots.
        engine.setBaseSpeed(3)
        engine.setAudioEffects(.init(voiceBoost: true, smartSpeed: true, automaticAdSkipping: true, manualPosition: 1.25))
        sink.drainRendererQueue()
        XCTAssertEqual(sink.totalEnqueuedFrames, 60_000) // A rebuild keeps the manual break and still cuts the next one.
        engine.setAudioEffects(PlaybackEngineEffects(automaticAdSkipping: true, manualPosition: 0.5))
        var arrived = false
        engine.seek(to: 0.5) { arrived = $0 }
        try await waitUntil { arrived }
        XCTAssertEqual(sink.totalEnqueuedFrames, 48_000) // 0.5–1 and 2–2.5.
    }

    func testPausedPrerollIsDiscardedOnInterruptionSeekAndTrackReplacement() async throws {
        let url = try SyntheticAudioFixtures.writeCAF(segments: [(3, -18, 440)])
        defer { try? FileManager.default.removeItem(at: url) }
        let manifest = PreparedManifest(version: 1, recordingId: "first", digest: String(repeating: "a", count: 64),
            objectVersion: "v1", size: 1, format: "WAV", durationSeconds: 3, analysisVersion: "fixture",
            intervals: [.init(start: 1, end: 2)])
        let source = PlaybackEngineSource(url: url, isCopy: true, manifest: manifest)
        let sink = FakeSampleBufferSink()
        let engine = SampleBufferPlaybackEngine(sink: sink, targetBufferDepthSeconds: 10)
        defer { engine.unload() }
        engine.callbacks.onAdSkipped = { _, _ in XCTFail("Unheard cut") }
        engine.setAudioEffects(PlaybackEngineEffects(automaticAdSkipping: true))
        engine.load(source: source, at: 0, generation: 1)
        engine.play(atRate: 1)
        try await waitUntil { engine.transportStatus == .playing && sink.totalEnqueuedFrames == 96_000 }
        sink.advanceClock(to: 0.5)
        engine.pause()
        try await waitUntil { sink.rate == 0 }
        engine.play(atRate: 1)
        try await waitUntil { sink.rate == 1 && sink.totalEnqueuedFrames == 72_000 }
        XCTAssertEqual(engine.currentTime, 0.5, accuracy: 0.0001)
        var arrived = false
        engine.seek(to: 2.25) { arrived = $0 }
        try await waitUntil { arrived }
        XCTAssertEqual(engine.currentTime, 2.25, accuracy: 0.0001)
        XCTAssertEqual(sink.totalEnqueuedFrames, 36_000)
        // A different copy at the same URL and duration has no verified intervals.
        engine.load(source: PlaybackEngineSource(url: url, isCopy: true), at: 0, generation: 2)
        engine.play(atRate: 1)
        try await waitUntil { engine.transportStatus == .playing && sink.totalEnqueuedFrames == 144_000 }
        sink.advanceClock(to: 2)
        try await waitUntil { engine.currentTime == 2 }
        XCTAssertEqual(engine.duration, 3)
    }

    // MARK: - CMSampleBuffer builder round-trip

    func testSampleBufferBuilderRoundTripsStereoInterleavedFloat32WithValidSampleSizes() throws {
        let format = PCMFormat(sampleRate: 48_000, channelCount: 2)
        let left: [Float] = (0..<512).map { Float(sin(Double($0) * 0.1)) * 0.5 }
        let right: [Float] = (0..<512).map { Float(cos(Double($0) * 0.2)) * 0.25 }
        let pts = CMTime(value: 1024, timescale: 48_000)

        let sbuf = try PCMSampleBufferBuilder.makeSampleBuffer(
            channels: [left, right],
            format: format,
            presentationTimeStamp: pts
        )
        XCTAssertTrue(CMSampleBufferDataIsReady(sbuf))
        XCTAssertEqual(CMSampleBufferGetNumSamples(sbuf), 512)
        XCTAssertEqual(CMSampleBufferGetTotalSampleSize(sbuf), 512 * 8)
        XCTAssertEqual(CMSampleBufferGetSampleSize(sbuf, at: 0), 8)
        XCTAssertEqual(CMSampleBufferGetPresentationTimeStamp(sbuf), pts)

        let formatDesc = try XCTUnwrap(CMSampleBufferGetFormatDescription(sbuf))
        let asbd = try XCTUnwrap(CMAudioFormatDescriptionGetStreamBasicDescription(formatDesc)).pointee
        XCTAssertEqual(asbd.mFormatFlags & kAudioFormatFlagIsNonInterleaved, 0)
        XCTAssertEqual(asbd.mBytesPerFrame, 8)
        XCTAssertEqual(asbd.mBytesPerPacket, 8)

        let extracted = try XCTUnwrap(PCMSampleBufferBuilder.extractChannels(from: sbuf))
        XCTAssertEqual(extracted.count, 2)
        XCTAssertEqual(extracted[0], left)
        XCTAssertEqual(extracted[1], right)
    }

    // MARK: - End-to-end MP3 & M4A playback, trimming, exact timeline, and EOF

    func testEndToEndMonoMP3TrimsSustainedSilencesMapsExactTimelineAndHitsEOF() async throws {
        let url = try SyntheticAudioFixtures.writeMonoMP3()
        defer { try? FileManager.default.removeItem(at: url) }

        let sink = FakeSampleBufferSink()
        // Use a large target buffer depth so the entire 4.5 s fixture decodes cleanly in one pass for deterministic inspection.
        let engine = SampleBufferPlaybackEngine(sink: sink, targetBufferDepthSeconds: 10.0)

        var readyInfo: PlaybackEngineReadyInfo?
        var endedGenerations: [Int] = []
        engine.callbacks.onReady = { _, info, _ in readyInfo = info }
        engine.callbacks.onEnded = { gen, _ in endedGenerations.append(gen) }

        engine.setBaseSpeed(1.0)
        engine.setAudioEffects(PlaybackEngineEffects(voiceBoost: false, smartSpeed: true))
        engine.load(source: PlaybackEngineSource(url: url, isCopy: true), at: 0, generation: 1)

        try await waitUntil { readyInfo != nil && sink.latestBoundaryTime != nil }

        let info = try XCTUnwrap(readyInfo)
        XCTAssertTrue(info.isPositionedAtStart)
        XCTAssertTrue(info.canPlayFastForward)
        XCTAssertTrue(info.canPlaySlowForward)
        XCTAssertEqual(try XCTUnwrap(info.duration), 4.5, accuracy: 0.15)
        XCTAssertEqual(sink.preparedFormats, [PCMFormat(sampleRate: 44_100, channelCount: 1)])
        XCTAssertEqual(engine.loadedURL, url)
        XCTAssertNotNil(engine.chapterAsset)

        // Verify monotonic presentation timestamps across all enqueued CMSampleBuffers.
        let buffers = sink.snapshotEnqueuedBuffers()
        XCTAssertGreaterThan(buffers.count, 1)
        var expectedPTS: Int64 = 0
        for sbuf in buffers {
            let pts = CMSampleBufferGetPresentationTimeStamp(sbuf)
            XCTAssertEqual(pts.value, expectedPTS)
            expectedPTS += Int64(CMSampleBufferGetNumSamples(sbuf))
        }

        // Original MP3 is ~4.50 s with two sustained silences (1.50 s and 1.00 s -> ~2.06 s trimmed at 1.0x)
        // and one short 0.14 s pause (untouched). Rendered duration should be ~2.44 s.
        let finalBoundary = try XCTUnwrap(sink.latestBoundaryTime)
        XCTAssertEqual(finalBoundary.value, expectedPTS)
        XCTAssertEqual(finalBoundary.seconds, 2.44, accuracy: 0.15)

        // Start playback at 1.0x and advance clock across cuts verifying exact zero-drift media timestamps.
        engine.play(atRate: 1.0)
        try await waitUntil { engine.transportStatus == .playing }
        XCTAssertEqual(sink.rate, 1.0)

        // Before first cut (0.25 s render == 0.25 s media).
        sink.advanceClock(to: 0.25)
        XCTAssertEqual(engine.currentTime, 0.25, accuracy: 0.05)

        // After first cut (~1.28 s removed at ~1.34 s render -> render 1.50 s corresponds to ~2.78 s media in speech 3).
        sink.advanceClock(to: 1.50)
        XCTAssertEqual(engine.currentTime, 2.78, accuracy: 0.08)

        // Advance to exact EOF boundary -> fires `onEnded` for generation 1!
        sink.advanceClock(to: finalBoundary.seconds)
        try await waitUntil { endedGenerations == [1] }
        XCTAssertEqual(engine.transportStatus, .paused)
        XCTAssertEqual(sink.rate, 0)

        // Verify concise sanitized stretch summary stats.
        let summary = try XCTUnwrap(engine.takeStretchSummary(at: Date()))
        XCTAssertEqual(summary.engine, .sampleBuffer)
        XCTAssertEqual(summary.cuts, 2)
        XCTAssertEqual(summary.trimmedSeconds, 2.06, accuracy: 0.15)
        XCTAssertEqual(summary.autoFlushes, 0)
        XCTAssertEqual(summary.underruns, 0)
        XCTAssertNil(engine.takeStretchSummary(at: Date()), "Taking summary must reset counters")
    }

    func testEndToEndStereoM4ATrimsAcrossBothChannelsAndHitsExactEOF() async throws {
        let url = try SyntheticAudioFixtures.writeStereoM4A()
        defer { try? FileManager.default.removeItem(at: url) }

        let sink = FakeSampleBufferSink()
        let engine = SampleBufferPlaybackEngine(sink: sink, targetBufferDepthSeconds: 10.0)

        var ready = false
        var ended = false
        engine.callbacks.onReady = { _, _, _ in ready = true }
        engine.callbacks.onEnded = { _, _ in ended = true }

        engine.setBaseSpeed(1.5)
        engine.setAudioEffects(PlaybackEngineEffects(voiceBoost: false, smartSpeed: true))
        engine.load(source: PlaybackEngineSource(url: url, isCopy: true), at: 0, generation: 1)

        try await waitUntil { ready && sink.latestBoundaryTime != nil }

        XCTAssertEqual(sink.preparedFormats, [PCMFormat(sampleRate: 44_100, channelCount: 2)])
        let rendered = sink.snapshotEnqueuedChannels()
        XCTAssertEqual(rendered.count, 2)
        XCTAssertEqual(rendered[0].count, rendered[1].count)
        XCTAssertNotEqual(rendered[0], rendered[1], "Stereo L and R channels must remain distinct")

        // At 1.5x, head = 0.30 s + 0.02 s guard = 0.32 s per cut -> trimmed ~ (1.50 - 0.32) + (1.00 - 0.32) = 1.86 s.
        let summary = try XCTUnwrap(engine.takeStretchSummary(at: Date()))
        XCTAssertEqual(summary.cuts, 2)
        XCTAssertEqual(summary.trimmedSeconds, 1.86, accuracy: 0.15)

        engine.play(atRate: 1.5)
        try await waitUntil { engine.transportStatus == .playing }
        XCTAssertEqual(sink.rate, 1.5)

        let boundary = try XCTUnwrap(sink.latestBoundaryTime)
        sink.advanceClock(to: boundary.seconds)
        try await waitUntil { ended }
    }

    // MARK: - Voice Boost gain/limiting vs bit-identical bypass, plus smooth crossfades

    func testVoiceBoostLiftsQuietSpeechAndBypassLeavesSpeechBitIdentical() async throws {
        // 0.60 s quiet speech (-30 dBFS) -> 0.80 s silence -> 0.60 s quiet speech (-30 dBFS)
        let url = try SyntheticAudioFixtures.writeCAF(
            sampleRate: 48_000,
            channelCount: 1,
            segments: [
                (0.60, -30.0, 2000.0),
                (0.80, nil, 0.0),
                (0.60, -30.0, 2000.0)
            ]
        )
        defer { try? FileManager.default.removeItem(at: url) }

        // Read raw source samples for bit-identical bypass comparison.
        let rawSource = LocalFilePCMSource(url: url)
        _ = rawSource.open(at: 0)
        var rawSpeech1: [Float] = []
        while rawSpeech1.count < 28_800 {
            if case .frames(let chunk) = rawSource.read(maxFrames: 4096) {
                rawSpeech1.append(contentsOf: chunk.channels[0])
            } else {
                break
            }
        }
        rawSource.close()
        rawSpeech1 = Array(rawSpeech1.prefix(28_800))

        // Run with Voice Boost OFF.
        let bypassSink = FakeSampleBufferSink()
        let bypassEngine = SampleBufferPlaybackEngine(sink: bypassSink, targetBufferDepthSeconds: 10.0)
        var bypassReady = false
        bypassEngine.callbacks.onReady = { _, _, _ in bypassReady = true }
        bypassEngine.setAudioEffects(PlaybackEngineEffects(voiceBoost: false, smartSpeed: true))
        bypassEngine.load(source: PlaybackEngineSource(url: url, isCopy: true), at: 0, generation: 1)
        try await waitUntil { bypassReady && bypassSink.latestBoundaryTime != nil }

        let bypassedSamples = bypassSink.snapshotEnqueuedChannels()[0]
        XCTAssertEqual(
            Array(bypassedSamples.prefix(28_800)),
            rawSpeech1,
            "Speech samples must be bit-identical when Voice Boost is OFF"
        )

        // Run with Voice Boost ON.
        let boostSink = FakeSampleBufferSink()
        let boostEngine = SampleBufferPlaybackEngine(sink: boostSink, targetBufferDepthSeconds: 10.0)
        var boostReady = false
        boostEngine.callbacks.onReady = { _, _, _ in boostReady = true }
        boostEngine.setAudioEffects(PlaybackEngineEffects(voiceBoost: true, smartSpeed: true))
        boostEngine.load(source: PlaybackEngineSource(url: url, isCopy: true), at: 0, generation: 1)
        try await waitUntil { boostReady && boostSink.latestBoundaryTime != nil }

        let boostedSamples = boostSink.snapshotEnqueuedChannels()[0]
        XCTAssertEqual(boostedSamples.count, bypassedSamples.count)
        XCTAssertTrue(boostedSamples.allSatisfy { $0.isFinite && abs($0) <= 1.0 })

        // Compare steady-state RMS over the second half of speech burst 1 (frames 14_400..<28_800).
        let bypassDb = rmsDb(Array(bypassedSamples[14_400..<28_800]))
        let boostDb = rmsDb(Array(boostedSamples[14_400..<28_800]))
        XCTAssertGreaterThan(boostDb - bypassDb, 3.0, "Voice Boost must lift quiet speech > +3 dB over bypass")
    }

    // MARK: - Pause/resume without replaying trimmed silence, seeks, and live Voice Boost toggle

    func testPauseResumeSeekAndLiveVoiceBoostTogglePreserveExactPosition() async throws {
        // 0.50 s speech -> 1.50 s silence (trimmed by 1.28 s) -> 1.00 s speech -> 1.50 s silence -> 1.00 s speech
        let url = try SyntheticAudioFixtures.writeCAF(
            sampleRate: 48_000,
            channelCount: 1,
            segments: [
                (0.50, -30.0, 2000.0),
                (1.50, nil, 0.0),
                (1.00, -30.0, 2000.0),
                (1.50, nil, 0.0),
                (1.00, -30.0, 2000.0)
            ]
        )
        defer { try? FileManager.default.removeItem(at: url) }

        let sink = FakeSampleBufferSink()
        let engine = SampleBufferPlaybackEngine(sink: sink, targetBufferDepthSeconds: 10.0)
        var ready = false
        engine.callbacks.onReady = { _, _, _ in ready = true }

        engine.setBaseSpeed(1.0)
        engine.setAudioEffects(PlaybackEngineEffects(voiceBoost: false, smartSpeed: true))
        engine.load(source: PlaybackEngineSource(url: url, isCopy: true), at: 0, generation: 1)
        try await waitUntil { ready && sink.latestBoundaryTime != nil }

        engine.play(atRate: 1.0)
        try await waitUntil { engine.transportStatus == .playing }

        // Advance past cut 1: 0.50 s speech + 0.22 s kept silence + 0.30 s into speech 2 = 1.02 s render == 2.30 s media.
        sink.advanceClock(to: 1.02, timescale: 48_000)
        let beforePause = engine.currentTime
        XCTAssertEqual(beforePause, 2.30, accuracy: 0.02)

        // Pause -> position stays exact; flush is NOT called so trimmed silence is never replayed on resume.
        let flushesBeforePause = sink.flushCount
        engine.pause()
        try await waitUntil { sink.rate == 0 }
        XCTAssertEqual(sink.flushCount, flushesBeforePause)
        XCTAssertEqual(engine.currentTime, beforePause, accuracy: 1e-4)

        // Resume -> stays at exact heard sample (2.30 s), never rewinds into trimmed silence.
        engine.play(atRate: 1.0)
        try await waitUntil { sink.rate == 1.0 }
        XCTAssertEqual(engine.currentTime, beforePause, accuracy: 1e-4)

        // Live toggle Voice Boost ON mid-playback: flushes & re-enqueues from exact current mediaTime (~2.30 s)
        // with boosted audio immediately.
        let flushesBeforeToggle = sink.flushCount
        engine.setAudioEffects(PlaybackEngineEffects(voiceBoost: true, smartSpeed: true))
        try await waitUntil { sink.flushCount > flushesBeforeToggle && sink.latestBoundaryTime != nil && sink.rate == 1.0 }
        XCTAssertEqual(engine.currentTime, beforePause, accuracy: 0.05)
        XCTAssertEqual(sink.rate, 1.0, "Live Voice Boost toggle while playing must keep playing")
        let postToggleSamples = sink.snapshotEnqueuedChannels()[0]
        // First ~0.70 s after 2.30 s is still speech burst 2 (2.30..3.00 s) and should now be boosted above -26 dBFS.
        let sampleCount = min(24_000, postToggleSamples.count)
        XCTAssertGreaterThan(sampleCount, 4800)
        XCTAssertGreaterThan(rmsDb(Array(postToggleSamples[4800..<sampleCount])), -26.0)

        // Seek backward to 0.20 s -> clears timeline, flushes, lands cleanly at 0.20 s.
        var seekFinished: Bool?
        engine.seek(to: 0.20) { ok in seekFinished = ok }
        try await waitUntil { seekFinished != nil }
        XCTAssertEqual(seekFinished, true)
        XCTAssertEqual(engine.currentTime, 0.20, accuracy: 0.02)
        XCTAssertEqual(sink.rate, 1.0)

        // Seek forward to 4.60 s (inside speech burst 3: 4.50..5.50 s).
        seekFinished = nil
        engine.seek(to: 4.60) { ok in seekFinished = ok }
        try await waitUntil { seekFinished != nil }
        XCTAssertEqual(seekFinished, true)
        XCTAssertEqual(engine.currentTime, 4.60, accuracy: 0.02)
    }

    // MARK: - Automatic flush recovery, format changes across episodes, failure & media-services reset

    func testAutomaticFlushRecoversFromMappedMediaTimeAndRespectsPausedState() async throws {
        // 0.50 s speech -> 1.50 s silence (trimmed 1.28 s) -> 2.00 s speech
        let url = try SyntheticAudioFixtures.writeCAF(
            sampleRate: 48_000,
            channelCount: 1,
            segments: [
                (0.50, -20.0, 1000.0),
                (1.50, nil, 0.0),
                (2.00, -20.0, 1200.0)
            ]
        )
        defer { try? FileManager.default.removeItem(at: url) }

        let sink = FakeSampleBufferSink()
        let engine = SampleBufferPlaybackEngine(sink: sink, targetBufferDepthSeconds: 10.0)
        var ready = false
        var logWhats: [String] = []
        engine.callbacks.onReady = { _, _, _ in ready = true }
        engine.callbacks.onLog = { what, _, _ in logWhats.append("\(what)") }

        engine.setBaseSpeed(1.0)
        engine.setAudioEffects(PlaybackEngineEffects(voiceBoost: false, smartSpeed: true))
        engine.load(source: PlaybackEngineSource(url: url, isCopy: true), at: 0, generation: 1)
        try await waitUntil { ready && sink.latestBoundaryTime != nil }

        engine.play(atRate: 1.0)
        try await waitUntil { sink.rate == 1.0 }

        // Render time 1.22 s corresponds to media time 2.50 s (0.50 + 0.22 + 0.50 render -> 2.00 + 0.50 media).
        sink.advanceClock(to: 1.22, timescale: 48_000)
        XCTAssertEqual(engine.currentTime, 2.50, accuracy: 0.02)

        // Simulate iOS automatic flush at render time 1.22 s (e.g. Bluetooth route switch).
        let flushesBefore = sink.flushCount
        sink.simulateAutomaticFlush(at: 1.22, timescale: 48_000)
        try await waitUntil {
            sink.flushCount > flushesBefore
                && sink.latestBoundaryTime != nil
                && sink.rate == 1.0
                && logWhats.contains("renderer flushed")
        }

        XCTAssertEqual(engine.currentTime, 2.50, accuracy: 0.02, "Auto-flush must re-enqueue from exact mapped mediaTime")
        XCTAssertEqual(sink.rate, 1.0, "Auto-flush while playing must resume playing seamlessly")
        XCTAssertTrue(logWhats.contains("renderer flushed"))

        // Now pause and trigger another auto-flush: must stay paused!
        engine.pause()
        try await waitUntil { sink.rate == 0 }
        let flushesWhilePaused = sink.flushCount
        let rateChangesAfterPause = sink.rateChanges.count
        sink.simulateAutomaticFlush(at: 0.0, timescale: 48_000)
        try await waitUntil {
            sink.flushCount > flushesWhilePaused
                && sink.latestBoundaryTime != nil
                && logWhats.count >= 2
        }
        XCTAssertEqual(sink.rate, 0, "Auto-flush while paused must never start playback")
        XCTAssertTrue(
            sink.rateChanges.dropFirst(rateChangesAfterPause).allSatisfy { $0.rate == 0 },
            "Auto-flush while paused must never apply a non-zero playback rate"
        )

        let summary = try XCTUnwrap(engine.takeStretchSummary(at: Date()))
        XCTAssertEqual(summary.autoFlushes, 2)
    }

    func testFormatTransitionAcrossConsecutiveEpisodesFailureAndMediaServicesReset() async throws {
        let mp3URL = try SyntheticAudioFixtures.writeMonoMP3()
        let cafURL = try SyntheticAudioFixtures.writeCAF(
            sampleRate: 48_000,
            channelCount: 2,
            segments: [(0.50, -20.0, 1000.0), (0.80, nil, 0.0), (0.50, -20.0, 1200.0)]
        )
        defer {
            try? FileManager.default.removeItem(at: mp3URL)
            try? FileManager.default.removeItem(at: cafURL)
        }

        let sink = FakeSampleBufferSink()
        let engine = SampleBufferPlaybackEngine(sink: sink, targetBufferDepthSeconds: 10.0)
        var readyGenerations: [Int] = []
        var failedGenerations: [Int] = []
        engine.callbacks.onReady = { gen, _, _ in readyGenerations.append(gen) }
        engine.callbacks.onFailed = { gen, _, _ in failedGenerations.append(gen) }

        // Episode 1: 44.1 kHz mono MP3.
        engine.load(source: PlaybackEngineSource(url: mp3URL, isCopy: true), at: 0, generation: 1)
        try await waitUntil { readyGenerations == [1] }

        // Episode 2: 48 kHz stereo CAF -> sink must receive prepare(for:) with the new format.
        engine.load(source: PlaybackEngineSource(url: cafURL, isCopy: true), at: 0, generation: 2)
        try await waitUntil { readyGenerations == [1, 2] }
        XCTAssertEqual(
            sink.preparedFormats,
            [
                PCMFormat(sampleRate: 44_100, channelCount: 1),
                PCMFormat(sampleRate: 48_000, channelCount: 2)
            ]
        )

        // Renderer failure surfaces cleanly through `onFailed`.
        sink.simulateFailure(NSError(domain: "AVFoundationErrorDomain", code: -11819))
        try await waitUntil { failedGenerations == [2] }
        XCTAssertTrue(engine.hasFailedLoad)

        // Media-services reset rebuilds sink cleanly and allows loading again.
        engine.resetAfterMediaServicesReset()
        try await waitUntil { sink.rebuildCount == 1 }
        XCTAssertFalse(engine.hasLoadedMedia)

        engine.load(source: PlaybackEngineSource(url: mp3URL, isCopy: true), at: 0, generation: 3)
        try await waitUntil { readyGenerations == [1, 2, 3] }
        XCTAssertEqual(sink.preparedFormats.last, PCMFormat(sampleRate: 44_100, channelCount: 1))
    }

    // MARK: - DualEngineCoordinator routing for Ticket 02 (.storedOnly) & speed range

    func testSteadyRateAcrossFullSpeedRangeWithoutChangingRateOnSilence() async throws {
        let url = try SyntheticAudioFixtures.writeCAF(
            sampleRate: 48_000,
            channelCount: 1,
            segments: [
                (0.40, -20.0, 1000.0),
                (1.20, nil, 0.0),
                (0.40, -20.0, 1200.0)
            ]
        )
        defer { try? FileManager.default.removeItem(at: url) }

        let sink = FakeSampleBufferSink()
        let engine = SampleBufferPlaybackEngine(sink: sink, targetBufferDepthSeconds: 10.0)
        var ready = false
        engine.callbacks.onReady = { _, _, _ in ready = true }

        engine.setBaseSpeed(0.5)
        engine.setAudioEffects(PlaybackEngineEffects(voiceBoost: false, smartSpeed: true))
        engine.load(source: PlaybackEngineSource(url: url, isCopy: true), at: 0, generation: 1)
        try await waitUntil { ready }

        engine.play(atRate: 0.5)
        try await waitUntil { sink.rate == 0.5 }
        engine.setBaseSpeed(2.0)
        try await waitUntil { sink.rate == 2.0 }
        engine.setBaseSpeed(3.0)
        try await waitUntil { sink.rate == 3.0 }

        // Rates applied while playing must only ever be the listener's chosen base speeds (never silence boosts).
        let nonZeroRates = sink.rateChanges.map(\.rate).filter { $0 > 0 }
        XCTAssertEqual(nonZeroRates, [0.5, 2.0, 3.0])
    }

    func testUnsupportedSourceOnStandardEngineKeepsAllMarkersAndSelectedVoiceBoost() async throws {
        let url = try SyntheticAudioFixtures.writeCAF(segments: [(0.5, -30, 2000), (0.5, -30, 500), (0.5, -30, 900)])
        defer { try? FileManager.default.removeItem(at: url) }
        let manifest = PreparedManifest(version: 1, recordingId: "fallback", digest: String(repeating: "a", count: 64),
            objectVersion: "v1", size: 1, format: "WAV", durationSeconds: 1.5, analysisVersion: "fixture",
            intervals: [.init(start: 0.5, end: 1)])
        let source = PlaybackEngineSource(url: url, isCopy: true, manifest: manifest)
        let player = AVQueuePlayer()
        let coordinator = DualEngineCoordinator(standardEngine: AVQueuePlaybackEngine(player: player),
            customEngineAvailability: { _ in .unsupported(.unsupportedFormat) })
        coordinator.callbacks.onAdSkipped = { _, _ in XCTFail("Standard fallback must not claim a cut") }
        for rate: Float in [1, 1.5, 3] {
            for smart in [false, true] {
                for boost in [false, true] {
                    defer { coordinator.unload() }
                    var readyItem: AVPlayerItem?
                    coordinator.callbacks.onReady = { [weak coordinator] _, _, _ in
                        XCTAssertTrue(coordinator?.isReady == true)
                        readyItem = player.currentItem
                        // The mix is built asynchronously after readiness. Dequeue before it
                        // attaches so only the reader can prepare or unprepare this stateful tap.
                        XCTAssertNil(readyItem?.audioMix)
                        player.removeAllItems()
                    }
                    coordinator.setAudioEffects(.init(voiceBoost: boost, smartSpeed: smart, automaticAdSkipping: true))
                    coordinator.setBaseSpeed(rate)
                    let result = coordinator.load(source: source, at: 0)
                    XCTAssertEqual(result.engine, .standard)
                    XCTAssertEqual(result.fallbackReason, .unsupportedFormat)
                    try await waitUntil { readyItem != nil && (!boost || readyItem?.audioMix != nil) }
                    let item = try XCTUnwrap(readyItem)
                    XCTAssertEqual(player.defaultRate, rate)
                    XCTAssertEqual(item.audioTimePitchAlgorithm, .timeDomain)
                    XCTAssertEqual(item.audioMix != nil, boost)
                    let mode = "rate=\(rate), smart=\(smart), boost=\(boost)"
                    let finished = XCTestExpectation(description: "Read standard playback (\(mode))")
                    let reading = Task {
                        defer { finished.fulfill() }
                        return try await Self.renderStandardAudio(asset: item.asset, mix: item.audioMix)
                    }
                    guard await XCTWaiter.fulfillment(of: [finished], timeout: 5) == .completed else {
                        reading.cancel()
                        return XCTFail("Standard playback stalled (\(mode))")
                    }
                    let output = try await reading.value
                    guard output.count == 72_000 else { return XCTFail("Incomplete standard playback") }
                    assertTones(output, starts: [0, 24_000, 48_000], frequencies: [2000, 500, 900])
                    let db = rmsDb(Array(output[12_000..<23_000]))
                    if boost { XCTAssertGreaterThan(db, -27, mode) } else { XCTAssertEqual(db, -30, accuracy: 0.1, mode) }
                }
            }
        }
    }

    // Pulling PCM synchronously must leave the main actor free to service player callbacks.
    @concurrent private static func renderStandardAudio(asset: AVAsset, mix: AVAudioMix?) async throws -> [Float] {
        let tracks = try await asset.loadTracks(withMediaType: .audio)
        return try autoreleasepool {
            let reader = try AVAssetReader(asset: asset)
            let audio = AVAssetReaderAudioMixOutput(audioTracks: tracks, audioSettings: [
                AVFormatIDKey: kAudioFormatLinearPCM, AVLinearPCMBitDepthKey: 32,
                AVSampleRateKey: 48_000, AVNumberOfChannelsKey: 1,
                AVLinearPCMIsFloatKey: true, AVLinearPCMIsNonInterleaved: false
            ])
            audio.audioMix = mix
            XCTAssertTrue(reader.canAdd(audio))
            reader.add(audio)
            XCTAssertTrue(reader.startReading())
            var output = [Float]()
            while let buffer = audio.copyNextSampleBuffer() {
                try Task.checkCancellation()
                output += try XCTUnwrap(PCMSampleBufferBuilder.extractChannels(from: buffer)?.first)
            }
            XCTAssertEqual(reader.status, .completed)
            return output
        }
    }

    func testCoordinatorRoutesDownloadedCopyToSampleBufferEngineAndKeepsStreamsOnStandard() async throws {
        let mp3URL = try SyntheticAudioFixtures.writeMonoMP3()
        defer { try? FileManager.default.removeItem(at: mp3URL) }

        let standard = StubStandardEngine()
        let sink = FakeSampleBufferSink()
        let custom = SampleBufferPlaybackEngine(sink: sink, targetBufferDepthSeconds: 10.0)
        var customCreated = 0
        let coordinator = DualEngineCoordinator(
            standardEngine: standard,
            makeCustomEngine: {
                customCreated += 1
                return custom
            },
            customEngineAvailability: { source in
                source.isCopy ? .supported : .unavailable
            }
        )

        var readyFromCustom = false
        var fallbacksLogged = 0
        coordinator.onFallbackLogged = { _, _ in fallbacksLogged += 1 }
        coordinator.callbacks.onReady = { _, _, _ in readyFromCustom = true }

        // Smart Speed ON + remote stream -> stays silently on standard engine (no custom creation, no fallback log).
        _ = coordinator.setAudioEffects(PlaybackEngineEffects(voiceBoost: false, smartSpeed: true))
        let streamResult = coordinator.load(
            source: PlaybackEngineSource(url: URL(string: "https://cdn.example.com/ep.mp3")!, isCopy: false),
            at: 0
        )
        XCTAssertEqual(streamResult.engine, .standard)
        XCTAssertEqual(customCreated, 0)
        XCTAssertEqual(fallbacksLogged, 0)

        // Smart Speed ON + downloaded copy -> routes to real SampleBufferPlaybackEngine!
        let copyResult = coordinator.load(
            source: PlaybackEngineSource(url: mp3URL, isCopy: true),
            at: 0
        )
        XCTAssertEqual(copyResult.engine, .sampleBuffer)
        XCTAssertEqual(customCreated, 1)
        try await waitUntil { readyFromCustom }
        XCTAssertEqual(coordinator.activeKind, .sampleBuffer)
        XCTAssertNotNil(coordinator.chapterAsset)
    }

    func testVoiceBoostPrepareFailureLogDetailsMapsProcessorErrorsWithoutGenericOther() {
        let auDetails = SampleBufferPlaybackEngine.voiceBoostPrepareFailureLogDetails(
            for: VoiceBoostProcessor.ProcessorError.audioUnitFailure(-10863),
            from: "stream"
        )
        XCTAssertTrue(auDetails.text.contains("why=audio-unit"))
        XCTAssertTrue(auDetails.text.contains("error=NSOSStatusErrorDomain -10863"))
        XCTAssertTrue(auDetails.text.contains("from=stream"))
        XCTAssertTrue(auDetails.text.contains("engine=sample-buffer"))
        XCTAssertFalse(auDetails.text.contains("other"))

        let formatDetails = SampleBufferPlaybackEngine.voiceBoostPrepareFailureLogDetails(
            for: VoiceBoostProcessor.ProcessorError.invalidFormat,
            from: "stored"
        )
        XCTAssertTrue(formatDetails.text.contains("why=unsupported-format"))
        XCTAssertTrue(formatDetails.text.contains("from=stored"))
        XCTAssertFalse(formatDetails.text.contains("other"))

        let componentDetails = SampleBufferPlaybackEngine.voiceBoostPrepareFailureLogDetails(
            for: VoiceBoostProcessor.ProcessorError.componentNotFound(1234),
            from: "stream"
        )
        XCTAssertTrue(componentDetails.text.contains("why=component-not-found"))
        XCTAssertTrue(componentDetails.text.contains("component=1234"))
        XCTAssertFalse(componentDetails.text.contains("other"))
    }

    // MARK: - Asking for more audio

    func testRefillDeadlinesUseListeningTimeAndLeaveRoomForDelayedTicks() {
        for step in 10...60 {
            let speed = Float(step) / 20
            let policy = SampleBufferRefill(depth: 1.2, speed: speed, checksBreaks: false)
            let delay = policy.delay(ahead: policy.target, waiting: false)
            XCTAssertGreaterThanOrEqual(delay, 0.59)
            let deadline = delay * Double(speed)
            XCTAssertFalse(policy.due(at: 0, nextTickIn: 0.5, deadline: deadline))
            let lastTick = (ceil(deadline / 0.5) - 1) * 0.5
            XCTAssertTrue(policy.due(at: lastTick, nextTickIn: 0.5, deadline: deadline))
            XCTAssertTrue(policy.due(at: deadline, nextTickIn: 0.5, deadline: deadline))
            XCTAssertFalse(policy.needsRoom(at: policy.target * 0.5))
            XCTAssertTrue(policy.needsRoom(at: policy.target * 0.1))
            XCTAssertEqual(policy.target / Double(speed) - delay, delay, accuracy: 0.001)
            XCTAssertEqual(policy.delay(ahead: 0.45, waiting: true), 0.4 / Double(speed), accuracy: 0.001)

            let legacy = SampleBufferRefill(depth: 1.2, speed: speed, checksBreaks: true)
            XCTAssertTrue(legacy.due(at: 0, nextTickIn: 0.1, deadline: 1))
            XCTAssertTrue(legacy.needsRoom(at: legacy.target))
            XCTAssertEqual(legacy.delay(ahead: legacy.target, waiting: false), 0.2)
        }
    }

    func testFrequentPositionCallbacksDoNotKeepToppingUpAnAlreadyHealthyBuffer() async throws {
        for speed: Float in [0.5, 1, 1.15, 2, 3] {
            let source = InterruptedRangeSource(samples: Array(repeating: 0.125, count: 40 * 48_000), available: 40 * 48_000)
            let sink = FakeSampleBufferSink()
            let engine = SampleBufferPlaybackEngine(sink: sink, sourceFactory: { _ in source })
            defer { engine.unload() }
            engine.setBaseSpeed(speed)
            engine.load(source: .init(url: URL(filePath: "/speech.caf"), isCopy: true), at: 0, generation: 1)
            engine.play(atRate: speed)
            try await waitUntil { engine.transportStatus == .playing }
            var refills = 0
            // Ten seconds of listening. The synchronizer reports every half
            // media second, so a faster speed produces more position callbacks.
            let ticks = Int((20 * speed).rounded())
            for step in 1...ticks {
                let time = Double(step) * 0.5
                let before = sink.totalEnqueuedFrames
                XCTAssertGreaterThan(Double(before) / 48_000, time)
                sink.advanceClock(to: time, timescale: 48_000)
                sink.drainRendererQueue()
                if sink.totalEnqueuedFrames > before { refills += 1 }
            }
            XCTAssertLessThanOrEqual(refills, 23, "Refilled too often at \(speed)×")
            XCTAssertEqual(sink.pullCount, 0)
            XCTAssertEqual(sink.rate, speed)
        }
    }

    func testFasterSpeedImmediatelyReplacesTheSlowerRefillDeadline() async throws {
        let source = InterruptedRangeSource(samples: Array(repeating: 0.5, count: 10 * 48_000), available: 10 * 48_000)
        let sink = FakeSampleBufferSink()
        let engine = SampleBufferPlaybackEngine(sink: sink, sourceFactory: { _ in source })
        defer { engine.unload() }
        engine.setBaseSpeed(0.5)
        engine.load(source: .init(url: URL(filePath: "/speech.caf"), isCopy: true), at: 0, generation: 1)
        engine.play(atRate: 0.5)
        try await waitUntil { engine.transportStatus == .playing }
        sink.advanceClock(to: 0.4, tick: false)
        engine.setBaseSpeed(3)
        sink.drainRendererQueue()
        XCTAssertGreaterThanOrEqual(sink.totalEnqueuedFrames, 4 * 48_000)
        XCTAssertEqual(sink.rate, 3)
        XCTAssertEqual(sink.pullCount, 0)
    }

    /// The renderer calls again at once while it has room. Left asked with enough queued, it kept a core of the
    /// owner's iPhone busy for as long as Smart Speed played (2026-12-28).
    func testRendererIsNotAskedAgainOnceEnoughIsQueuedPlayingOrPaused() async throws {
        let url = try SyntheticAudioFixtures.writeCAF(segments: [(30, -18, 440)])
        defer { try? FileManager.default.removeItem(at: url) }
        for speed: Float in [1, 3] {
            let sink = FakeSampleBufferSink()
            let engine = SampleBufferPlaybackEngine(sink: sink)
            defer { engine.unload() }
            engine.setAudioEffects(.init(smartSpeed: true))
            engine.setBaseSpeed(speed)
            engine.load(source: .init(url: url, isCopy: true), at: 0, generation: 1)
            // The same depth in listening time at every speed.
            let depth = Int(1.2 * Double(speed) * 48_000)
            try await waitUntil { engine.isReady && sink.totalEnqueuedFrames >= depth }
            try await assertQuiet(sink, "paused before playing at \(speed)×")

            engine.play(atRate: speed)
            try await waitUntil { sink.rate == speed }
            try await assertQuiet(sink, "playing at \(speed)×")

            // The refill timer alone keeps it topped up.
            sink.advanceClock(to: Double(speed), tick: false)
            try await waitUntil { sink.totalEnqueuedFrames >= depth + Int(Double(speed) * 48_000) }

            engine.pause()
            try await waitUntil { sink.rate == 0 }
            try await assertQuiet(sink, "paused at \(speed)×")
        }
    }

    func testRendererIsNotAskedAgainWhileTheStreamHasNothingToGive() async throws {
        let source = InterruptedRangeSource(available: 24_000)
        let sink = FakeSampleBufferSink()
        let engine = SampleBufferPlaybackEngine(sink: sink, sourceFactory: { _ in source })
        defer { engine.unload() }
        engine.setAudioEffects(.init(smartSpeed: true))
        engine.load(source: .init(url: try XCTUnwrap(URL(string: "https://example.invalid/a.mp3")), isCopy: false),
                    at: 0, generation: 1)
        engine.play(atRate: 1)
        try await waitUntil { sink.rate == 1 && source.requestedMissingRange }
        try await assertQuiet(sink, "waiting for the network")
        let before = sink.totalEnqueuedFrames
        source.deliver()
        try await waitUntil { sink.totalEnqueuedFrames > before }
    }

    func testRendererWithNoRoomIsAskedUntilItHasSome() async throws {
        let url = try SyntheticAudioFixtures.writeCAF(segments: [(5, -18, 440)])
        defer { try? FileManager.default.removeItem(at: url) }
        let sink = FakeSampleBufferSink()
        sink.isReadyForMoreMediaData = false
        let engine = SampleBufferPlaybackEngine(sink: sink)
        defer { engine.unload() }
        engine.setAudioEffects(.init(smartSpeed: true))
        engine.load(source: .init(url: url, isCopy: true), at: 0, generation: 1)
        try await waitUntil { engine.isReady }
        XCTAssertEqual(sink.totalEnqueuedFrames, 0)
        sink.isReadyForMoreMediaData = true
        try await waitUntil { sink.totalEnqueuedFrames >= 57_600 }
        try await assertQuiet(sink, "once it had room")
    }

    private func assertQuiet(_ sink: FakeSampleBufferSink, _ when: String) async throws {
        try await Task.sleep(for: .milliseconds(50))
        let before = sink.pullCount
        try await Task.sleep(for: .milliseconds(200))
        XCTAssertLessThanOrEqual(sink.pullCount - before, 2, "Asked over and over \(when)")
    }

    func testLiveRendererRarelyAsksForMoreWhilePlaying() async throws {
        let url = try SyntheticAudioFixtures.writeCAF(segments: [(10, -24, 440)])
        defer { try? FileManager.default.removeItem(at: url) }
        let sink = CountingLiveSink()
        let engine = SampleBufferPlaybackEngine(sink: sink)
        defer { engine.unload() }
        engine.setAudioEffects(.init(smartSpeed: true))
        engine.load(source: .init(url: url, isCopy: true), at: 0, generation: 1)
        engine.play(atRate: 1)
        try await waitUntil(timeout: 10) { sink.rate == 1 && sink.enqueuedCount > 0 }
        let before = sink.pullCount
        try await Task.sleep(for: .seconds(2))
        XCTAssertNotEqual(sink.status, .failed)
        XCTAssertLessThan(sink.pullCount - before, 100, "Apple's renderer asked over and over in two seconds")
    }

    func testLiveAVSampleBufferAudioRendererAcceptsInterleavedMonoAndStereoPCM() throws {
        // Regression test for build 38.1 silence: `PCMSampleBufferBuilder` must emit interleaved Float32
        // `CMSampleBuffer`s via `CMAudioSampleBufferCreateReadyWithPacketDescriptions` with valid sample sizes
        // (`totalSampleSize == frames * 4 * channels`, `sampleSize(at: 0) == 4 * channels`) rather than
        // non-interleaved `CMSampleBufferCreate` buffers that report `totalSampleSize == 0` (`-12735`).
        let sampleRate = 44_100.0
        let frameCount = 4096

        var left = [Float](repeating: 0, count: frameCount)
        var right = [Float](repeating: 0, count: frameCount)
        for i in 0..<frameCount {
            let v = Float(sin(2.0 * Double.pi * 440.0 * Double(i) / sampleRate)) * 0.25
            left[i] = v
            right[i] = -v
        }

        // Verify both `bufferList:` (production `enqueueBlock` path) and `channels:` overloads for mono & stereo.
        let scratch = PCMScratchBuffer()
        defer { scratch.release() }

        for (channels, label) in [([left], "mono"), ([left, right], "stereo")] {
            let format = PCMFormat(sampleRate: sampleRate, channelCount: UInt32(channels.count))
            let expectedFrameBytes = 4 * channels.count
            let expectedTotalBytes = frameCount * expectedFrameBytes
            let desc = try PCMSampleBufferBuilder.makeFormatDescription(for: format)

            let abl = try XCTUnwrap(scratch.load(channels: channels, frameCount: frameCount))
            let sbuf = try PCMSampleBufferBuilder.makeSampleBuffer(
                bufferList: UnsafePointer(abl),
                frameCount: frameCount,
                format: format,
                formatDescription: desc,
                presentationTimeStamp: CMTime(value: 0, timescale: 44_100)
            )
            XCTAssertTrue(CMSampleBufferDataIsReady(sbuf), "\(label) must be dataReady")
            XCTAssertEqual(CMSampleBufferGetNumSamples(sbuf), frameCount, "\(label) frame count")
            XCTAssertEqual(CMSampleBufferGetTotalSampleSize(sbuf), expectedTotalBytes, "\(label) total sample size")
            XCTAssertEqual(CMSampleBufferGetSampleSize(sbuf, at: 0), expectedFrameBytes, "\(label) per-frame size")

            let extracted = try XCTUnwrap(PCMSampleBufferBuilder.extractChannels(from: sbuf))
            XCTAssertEqual(extracted, channels, "\(label) round-trip samples")

            let sink = AVSampleBufferSink()
            sink.prepare(for: format)
            sink.setRate(0, time: .zero)
            sink.enqueue(sbuf)
            sink.setRate(1.15, time: .zero)
            Thread.sleep(forTimeInterval: 0.1)
            XCTAssertNotEqual(sink.status, .failed, "\(label) live AVSampleBufferAudioRenderer failed: \(String(describing: sink.error))")
            XCTAssertNil(sink.error, "\(label) live AVSampleBufferAudioRenderer error")
            sink.setRate(0, time: .invalid)
            sink.flush()
        }
    }
}

@MainActor
private final class StubStandardEngine: PlaybackEngine {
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

    func load(source: PlaybackEngineSource, at position: Double, generation: Int) {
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

final class AdBreakOutputTests: XCTestCase {
    private func reader(_ rate: Double, _ interval: PreparedManifest.Interval, duration: Double) -> AdBreakReader {
        let manifest = PreparedManifest(version: 1, recordingId: "take", digest: String(repeating: "a", count: 64),
                                        objectVersion: "one", size: 512, format: "MP3", durationSeconds: duration,
                                        analysisVersion: "fixture", intervals: [interval])
        return AdBreakReader(manifest: manifest, format: .init(sampleRate: rate, channelCount: 1),
                             baseSpeed: 1, smartSpeed: false, manualPosition: nil)
    }

    func testStoredBreaksGroupBeforeFrameRoundingAndManualEntrySuppressesTheWholeGroup() throws {
        let intervals: [PreparedManifest.Interval] = [
            .init(start: 0, end: 1.0001), .init(start: 1.0001, end: 2),
            .init(start: 2.8, end: 3), .init(start: 4.1, end: 5), .init(start: 7, end: 8),
            .init(start: 10.001, end: 11)
        ]
        let manifest = PreparedManifest(version: 1, recordingId: "stored", digest: String(repeating: "a", count: 64),
            objectVersion: "one", size: 512, format: "MP3", durationSeconds: 11, analysisVersion: "astra-6.3-v6",
            intervals: intervals)
        let pinned = try JSONDecoder().decode(PreparedManifest.self, from: JSONEncoder().encode(manifest))
        let format = PCMFormat(sampleRate: 1000, channelCount: 1)
        for (resume, manual) in [(0, false), (3600, false), (3600, true)] {
            let position = Double(resume) / 1000
            let reader = AdBreakReader(manifest: pinned, format: format, baseSpeed: 3, smartSpeed: true,
                manualPosition: manual ? position : nil, startingAt: position)
            var input = [PCMChunk(channels: [(resume..<11_000).map(Float.init)], mediaStartFrame: Int64(resume), format: format)]
            var heard = [Float]()
            var skips = [PreparedManifest.Interval]()
            for _ in 0..<20 {
                let step = reader.read(canPrepare: true) { input.isEmpty ? .eof : .frames(input.removeFirst()) }
                if let cut = step.skipped { skips.append(cut) }
                if case .frames(let chunk)? = step.output { heard += chunk.channels[0] }
                if case .eof? = step.output { break }
            }
            let first: [PreparedManifest.Interval] = manual ? [] : [.init(start: position, end: 8)]
            XCTAssertEqual(skips, first + [.init(start: 10.001, end: 11)])
            XCTAssertTrue(heard == ((manual ? resume : 8000)..<10_001).map(Float.init))
        }
        XCTAssertEqual(pinned.intervals, intervals)
    }

    func testDecemberStereoBreakSkipsOnceOrReplaysEveryFrameOnDelayedRangeTimeout() {
        let manifest = PreparedManifest(version: 1, recordingId: "stored", digest: String(repeating: "a", count: 64),
            objectVersion: "one", size: 512, format: "MP3", durationSeconds: 3000, analysisVersion: "astra-6.3-v6",
            intervals: [.init(start: 2740.4, end: 2830.3), .init(start: 2831.1, end: 2862), .init(start: 2863.1, end: 2894.2)])
        let format = PCMFormat(sampleRate: 48_000, channelCount: 2)
        let start: Int64 = 131_539_200, end: Int64 = 138_921_600
        let gap = start + 140 * 48_000 // More than 48 MiB already decoded.
        let stop = end + 48_000
        for timeout in [false, true] {
            let retention = PCMRetention()
            let reader = AdBreakReader(manifest: manifest, format: format, baseSpeed: 3, smartSpeed: true,
                                       manualPosition: nil, startingAt: 2739.4, retention: retention)
            reader.playbackWanted = true
            var cursor = start - 48_000
            var expected = cursor
            var waited = false
            var skips = [PreparedManifest.Interval]()
            func pull() -> PCMSourceReadResult {
                if cursor == gap && !waited { return .waiting }
                if cursor == stop { return .eof }
                let edge = [start, gap, end, stop].first { $0 > cursor }!
                let size = min(4096, Int(edge - cursor))
                let value: Float = cursor < start ? 1 : cursor < end ? 2 : 3
                defer { cursor += Int64(size) }
                return .frames(PCMChunk(channels: [Array(repeating: value, count: size),
                    Array(repeating: -value, count: size)], mediaStartFrame: cursor, format: format))
            }
            for _ in 0..<5000 {
                let step = reader.read(canPrepare: true, playableSeconds: 1, pull: pull)
                XCTAssertLessThanOrEqual(retention.memoryBytes, 48 * 1024 * 1024)
                if let cut = step.skipped {
                    skips.append(cut)
                    XCTAssertEqual(expected, start)
                    expected = end
                }
                switch step.output {
                case .waiting?:
                    waited = true
                    if timeout { XCTAssertTrue(reader.expireWait(for: start)) }
                case .frames(let chunk)?:
                    let marker: Float = expected < start ? 1 : expected < end ? 2 : 3
                    guard chunk.mediaStartFrame == expected, timeout || marker != 2,
                          chunk.channels[0].allSatisfy({ $0 == marker }),
                          chunk.channels[1].allSatisfy({ $0 == -marker }) else {
                        return XCTFail("Lost or leaked stereo marker at frame \(expected)")
                    }
                    expected = chunk.mediaEndFrame
                case .eof?: break
                case nil: continue
                default: return XCTFail("Unexpected playback failure")
                }
                if case .eof? = step.output { break }
            }
            XCTAssertTrue(waited)
            XCTAssertEqual(retention.memoryBytes, 0)
            XCTAssertEqual(expected, stop)
            XCTAssertEqual(skips, timeout ? [] : [.init(start: 2740.4, end: 2894.2)])
        }
    }

    func testResumeNearTheEndOfTheDecemberBreakKeepsTheFirst44100HzSpeechFrame() {
        let decoder = reader(44_100, .init(start: 2740.4, end: 2894.2), duration: 3000)
        let frame: Int64 = 127_634_220
        let format = PCMFormat(sampleRate: 44_100, channelCount: 1)
        let speech = [Float](repeating: 0.25, count: 10_000)
        let input = PCMChunk(channels: [[Float](repeating: -0.5, count: 4410) + speech],
                             mediaStartFrame: frame - 4410, format: format)
        let cut = decoder.read(canPrepare: true) { .frames(input) }
        XCTAssertEqual(cut.skipped, .init(start: 2894.1, end: 2894.2))
        guard case .frames(let chunk)? = decoder.read(canPrepare: true, pull: { .eof }).output else {
            return XCTFail("Missing editorial tail")
        }
        XCTAssertEqual(chunk.mediaStartFrame, frame)
        XCTAssertTrue(chunk.channels[0] == speech)
    }

    func testDiscontinuousChunksWithRepeatedOffsetsKeepTheirOwnSamplesOnAbandon() {
        let decoder = reader(1000, .init(start: 0, end: 2), duration: 3)
        let format = PCMFormat(sampleRate: 1000, channelCount: 1)
        let first = PCMChunk(channels: [[1, 2]], mediaStartFrame: 0, format: format)
        let repeated = PCMChunk(channels: [[3, 4]], mediaStartFrame: 0, format: format)
        for chunk in [first, repeated] {
            XCTAssertNil(decoder.read(canPrepare: true) { .frames(chunk) }.skipped)
        }
        for expected in [first, repeated] {
            guard case .frames(let heard)? = decoder.read(canPrepare: true, pull: { .eof }).output else {
                return XCTFail("Missing original audio on discontinuity")
            }
            XCTAssertEqual(heard, expected)
        }
    }

    func testLongBreakBuildsExtraPlaybackHeadroomOnlyOnApproach() {
        let ad = reader(48_000, .init(start: 30, end: 183.8), duration: 200)
        XCTAssertEqual(ad.preparationDepth(at: 0, speed: 1), 0)
        XCTAssertEqual(ad.preparationDepth(at: 25, speed: 1), 4)
        XCTAssertEqual(ad.preparationDepth(at: 15, speed: 3), 12)
        XCTAssertEqual(ad.preparationDepth(at: 28, speed: 0.5), 2)
        let short = reader(48_000, .init(start: 30, end: 40), duration: 200)
        XCTAssertEqual(short.preparationDepth(at: 29, speed: 1), 0)
    }

    func testStreamCannotCommitWhenRewindStorageFailsOnTheLastPull() {
        // Three seconds fit in RAM. The fourth pull would fit only by throwing
        // away the active stream's rewind window and retrying the same block.
        let rate = 48_000
        let samples = (1...4).flatMap { Array(repeating: Float($0), count: rate) }
        let source = InterruptedRangeSource(samples: samples, available: samples.count, allowSeek: false)
        let retention = PCMRetention(memoryLimit: 3 * rate * 4, spillLimit: 0)
        let stream = BufferedStreamFrames(retention: retention)
        let manifest = PreparedManifest(version: 1, recordingId: "stream", digest: String(repeating: "a", count: 64),
            objectVersion: "one", size: 1, format: "MP3", durationSeconds: 4, analysisVersion: "astra-6.3-v7",
            intervals: [.init(start: 1, end: 3.5)])
        let reader = AdBreakReader(manifest: manifest, format: .init(sampleRate: Double(rate), channelCount: 1),
                                   baseSpeed: 1, smartSpeed: false, manualPosition: nil, retention: retention)
        var heard = [Float]()
        for _ in 0..<12 {
            let step = reader.read(canPrepare: true) { stream.read(from: source, maxFrames: rate) }
            XCTAssertNil(step.skipped)
            if case .frames(let chunk)? = step.output { heard += chunk.channels[0] }
            if case .eof? = step.output { break }
        }
        XCTAssertTrue(heard == samples)
    }

    func testStreamUndoCoversDeliveryToTheMainQueueThenReleasesTheWindow() {
        let stream = BufferedStreamFrames()
        let source = InterruptedRangeSource()
        _ = stream.read(from: source, maxFrames: 48_000)
        let rendered = ContinuousClock.now
        stream.preserveUndo(for: .init(start: 0, end: 0.5), now: rendered)
        // The UI received the skip a second after the renderer crossed it.
        stream.discard(before: 48_000, now: rendered.advanced(by: .milliseconds(15_999)))
        XCTAssertTrue(stream.rewind(to: 0))
        _ = stream.read(from: source, maxFrames: 48_000)
        stream.discard(before: 48_000, now: rendered.advanced(by: .seconds(21)))
        XCTAssertFalse(stream.rewind(to: 0))
        XCTAssertEqual(stream.retention.memoryBytes, 0)
    }

    func testExhaustedRollbackStorageReplaysTheFailedPullAndPrefixOnce() {
        let format = PCMFormat(sampleRate: 1000, channelCount: 1)
        let manifest = PreparedManifest(version: 1, recordingId: "limited", digest: String(repeating: "a", count: 64),
            objectVersion: "one", size: 1, format: "MP3", durationSeconds: 5, analysisVersion: "astra-6.3-v7",
            intervals: [.init(start: 0, end: 3)])
        let retention = PCMRetention(memoryLimit: 4000, spillLimit: 4000)
        let reader = AdBreakReader(manifest: manifest, format: format, baseSpeed: 1, smartSpeed: false,
                                   manualPosition: nil, retention: retention)
        var input = (0..<5).map { index in
            PCMChunk(channels: [Array(repeating: Float(index), count: 1000)],
                     mediaStartFrame: Int64(index * 1000), format: format)
        }
        let original = input
        var heard = [PCMChunk]()
        for _ in 0..<12 {
            let step = reader.read(canPrepare: true) { input.isEmpty ? .eof : .frames(input.removeFirst()) }
            XCTAssertNil(step.skipped)
            if case .frames(let chunk)? = step.output { heard.append(chunk) }
            if case .eof? = step.output { break }
        }
        XCTAssertTrue(heard == original)
        XCTAssertEqual(retention.memoryBytes, 0)
    }

    func testReaderDelayedOpeningRangesSkipOnArrivalAndResumeInsideTheBreak() {
        for start: Int64 in [0, 500] {
            let decoder = reader(1000, .init(start: 0, end: 2), duration: 3)
            let format = PCMFormat(sampleRate: 1000, channelCount: 1)
            let first = PCMChunk(channels: [Array(repeating: 1, count: 1000 - Int(start))],
                                 mediaStartFrame: start, format: format)
            let next = PCMChunk(channels: [Array(repeating: 1, count: 1000) + Array(repeating: 2, count: 300)],
                                mediaStartFrame: 1000, format: format)
            XCTAssertNil(decoder.read(canPrepare: true) { .frames(first) }.output)
            guard case .waiting? = decoder.read(canPrepare: true, pull: { .waiting }).output else {
                return XCTFail("Opening cut was abandoned between ranges")
            }
            XCTAssertEqual(decoder.read(canPrepare: true) { .frames(next) }.skipped,
                           .init(start: Double(start) / 1000, end: 2))
            guard case .frames(let kept)? = decoder.read(canPrepare: true, pull: { .eof }).output else {
                return XCTFail("Missing post-break marker")
            }
            XCTAssertEqual(kept.channels, [Array(repeating: 2, count: 300)])
        }
    }

    func testCloseOpeningBreaksShareOneDeadlineAndKeepBothSpeechMarkers() {
        let format = PCMFormat(sampleRate: 1000, channelCount: 1)
        let intervals: [PreparedManifest.Interval] = [.init(start: 0, end: 1), .init(start: 1.1, end: 2),
                                                       .init(start: 2.2, end: 3)]
        let manifest = PreparedManifest(version: 1, recordingId: "fixture", digest: String(repeating: "a", count: 64),
            objectVersion: "v1", size: 512, format: "MP3", durationSeconds: 4, analysisVersion: "astra-6.3-v7",
            intervals: intervals)
        let reader = AdBreakReader(manifest: manifest, format: format, baseSpeed: 1, smartSpeed: true, manualPosition: nil, startingAt: 0)
        var timers = [TimeInterval]()
        reader.onWait = { seconds, _ in timers.append(seconds) }
        func pcm(_ frame: Int64, _ samples: [Float]) -> PCMChunk {
            PCMChunk(channels: [samples], mediaStartFrame: frame, format: format)
        }
        let start = pcm(0, Array(repeating: 1, count: 500))
        _ = reader.read(canPrepare: true) { .frames(start) }
        _ = reader.read(canPrepare: true) { .waiting }
        XCTAssertTrue(timers.isEmpty)
        reader.playbackWanted = true
        var queued = 0.0
        for (index, offset) in [500, 1100].enumerated() {
            let speech = [Float](repeating: Float(index + 2), count: index == 0 ? 100 : 200)
            let range = pcm(Int64(offset), Array(repeating: 1, count: index == 0 ? 500 : 900) + speech)
            let cut = reader.read(canPrepare: true, playableSeconds: queued) { .frames(range) }
            XCTAssertEqual(cut.skipped, intervals[index])
            guard case .frames(let marker)? = reader.read(canPrepare: true, pull: { .waiting }).output else {
                return XCTFail("Lost speech between nearby breaks")
            }
            XCTAssertEqual(marker.channels, [speech])
            queued += Double(speech.count) / 1000
        }
        let held = pcm(2200, Array(repeating: 1, count: 500))
        _ = reader.read(canPrepare: true, playableSeconds: queued) { .frames(held) }
        _ = reader.read(canPrepare: true, playableSeconds: queued) { .waiting }
        XCTAssertEqual(timers, [2])
        XCTAssertTrue(reader.expireWait(for: nil, playableSeconds: queued))
        XCTAssertFalse(reader.expireWait(for: nil))
        guard case .frames(let replay)? = reader.read(canPrepare: true, pull: { .waiting }).output else {
            return XCTFail("Did not release the third ad when the original deadline expired")
        }
        XCTAssertEqual(replay, held)
    }

    func testOpeningTimeoutDuringDecodeCannotBuyAnotherWaitBeforeFirstCut() {
        let format = PCMFormat(sampleRate: 1000, channelCount: 1)
        let manifest = PreparedManifest(version: 1, recordingId: "fixture", digest: String(repeating: "a", count: 64),
            objectVersion: "v1", size: 512, format: "MP3", durationSeconds: 4, analysisVersion: "fixture",
            intervals: [.init(start: 0, end: 1), .init(start: 1.1, end: 2)])
        let reader = AdBreakReader(manifest: manifest, format: format, baseSpeed: 1, smartSpeed: true, manualPosition: nil, startingAt: 0)
        var timers = [TimeInterval]()
        reader.onWait = { seconds, _ in timers.append(seconds) }
        reader.playbackWanted = true
        let held = PCMChunk(channels: [Array(repeating: 1, count: 500)], mediaStartFrame: 0, format: format)
        _ = reader.read(canPrepare: true) { .frames(held) }
        _ = reader.expireWait(for: nil)
        _ = reader.read(canPrepare: true) { .waiting }
        XCTAssertEqual(timers, [2])
        guard case .frames(let replay)? = reader.read(canPrepare: true, pull: { .waiting }).output else {
            return XCTFail("Opened a second wait before starting playback")
        }
        XCTAssertEqual(replay, held)
    }

    func testOpeningDeadlineWakesQueuedSpeechEvenWhenBytesStopBetweenBreaks() {
        let format = PCMFormat(sampleRate: 1000, channelCount: 1)
        let manifest = PreparedManifest(version: 1, recordingId: "fixture", digest: String(repeating: "a", count: 64),
            objectVersion: "v1", size: 512, format: "MP3", durationSeconds: 4, analysisVersion: "fixture",
            intervals: [.init(start: 0, end: 1), .init(start: 1.5, end: 2)])
        let reader = AdBreakReader(manifest: manifest, format: format, baseSpeed: 1, smartSpeed: false,
                                   manualPosition: nil, startingAt: 0)
        var waits = [TimeInterval]()
        reader.onWait = { seconds, _ in waits.append(seconds) }
        reader.playbackWanted = true
        let chunk = PCMChunk(channels: [Array(repeating: 1, count: 1300)], mediaStartFrame: 0, format: format)
        XCTAssertEqual(reader.read(canPrepare: true) { .frames(chunk) }.skipped, manifest.intervals.first)
        guard case .frames(let speech)? = reader.read(canPrepare: true, pull: { .waiting }).output else {
            return XCTFail("Missing gap")
        }
        XCTAssertEqual(speech.frameCount, 300)
        _ = reader.read(canPrepare: true, playableSeconds: 0.3) { .waiting }
        XCTAssertTrue(reader.expireWait(for: nil))
        XCTAssertFalse(reader.expireWait(for: nil))
        // Once the queued gap plays, a midroll can spend its own remaining headroom.
        let rest = PCMChunk(channels: [Array(repeating: 1, count: 400)], mediaStartFrame: 1300, format: format)
        _ = reader.read(canPrepare: true) { .frames(rest) }
        _ = reader.read(canPrepare: true) { .waiting }
        _ = reader.read(canPrepare: true, playableSeconds: 0.5) { .waiting }
        XCTAssertEqual(waits, [2, 0.2])
        XCTAssertFalse(reader.expireWait(for: nil), "A stale opening timer cannot release the midroll")
    }

    func testPausedOpeningWaitStartsItsDeadlineOnlyWhenPlayIsRequested() {
        let format = PCMFormat(sampleRate: 1000, channelCount: 1)
        let decoder = reader(1000, .init(start: 0, end: 2), duration: 3)
        let opening = PCMChunk(channels: [Array(repeating: 1, count: 1000)], mediaStartFrame: 0, format: format)
        let next = PCMChunk(channels: [Array(repeating: 1, count: 1000) + Array(repeating: 2, count: 300)],
                            mediaStartFrame: 1000, format: format)
        var now: TimeInterval = 0
        var deadline: TimeInterval?
        decoder.onWait = { seconds, _ in deadline = now + seconds }
        XCTAssertNil(decoder.read(canPrepare: true) { .frames(opening) }.output)
        _ = decoder.read(canPrepare: true) { .waiting }
        now = 10
        XCTAssertNil(deadline)
        XCTAssertFalse(decoder.expireWait(for: 0))
        decoder.playbackWanted = true
        XCTAssertEqual(deadline, 12)
        now = 11
        _ = decoder.read(canPrepare: true) { .waiting }
        XCTAssertEqual(deadline, 12)
        XCTAssertEqual(decoder.read(canPrepare: true) { .frames(next) }.skipped, .init(start: 0, end: 2))
        XCTAssertFalse(decoder.expireWait(for: 0))
        guard case .frames(let speech)? = decoder.read(canPrepare: true, pull: { .eof }).output else {
            return XCTFail("Missing speech after the paused opening")
        }
        XCTAssertEqual(speech.channels, [Array(repeating: 2, count: 300)])
    }

    func testMidrollRefillKeepsBothSpeechMarkersAndSkipsOnlyTheAd() {
        let format = PCMFormat(sampleRate: 1000, channelCount: 1)
        let decoder = reader(1000, .init(start: 1, end: 2), duration: 3)
        decoder.playbackWanted = true
        let prefix = PCMChunk(channels: [Array(repeating: 2, count: 1000)], mediaStartFrame: 0, format: format)
        let ad = PCMChunk(channels: [Array(repeating: 1, count: 500)], mediaStartFrame: 1000, format: format)
        let ending = PCMChunk(channels: [Array(repeating: 1, count: 500) + Array(repeating: 3, count: 500)],
                              mediaStartFrame: 1500, format: format)
        guard case .frames(let speech)? = decoder.read(canPrepare: true, pull: { .frames(prefix) }).output else {
            return XCTFail("Missing speech before the break")
        }
        XCTAssertEqual(speech, prefix)
        XCTAssertNil(decoder.read(canPrepare: true) { .frames(ad) }.output)
        var waits = [TimeInterval]()
        decoder.onWait = { seconds, _ in waits.append(seconds) }
        guard case .waiting? = decoder.read(canPrepare: true, playableSeconds: 1, pull: { .waiting }).output else {
            return XCTFail("Released the ad while there was still speech to play")
        }
        _ = decoder.read(canPrepare: true, playableSeconds: 0.9) { .waiting }
        XCTAssertEqual(waits, [0.7])
        XCTAssertEqual(decoder.read(canPrepare: true) { .frames(ending) }.skipped, .init(start: 1, end: 2))
        XCTAssertFalse(decoder.expireWait(for: 1000))
        guard case .frames(let tail)? = decoder.read(canPrepare: true, pull: { .eof }).output else {
            return XCTFail("Missing speech after the break")
        }
        XCTAssertEqual(tail.mediaStartFrame, 2000)
        XCTAssertEqual(tail.channels, [Array(repeating: 3, count: 500)])
    }

    func testReaderOpeningTimeoutReplaysOnceAndUnknownMidrollHeadroomNeverWaits() {
        let format = PCMFormat(sampleRate: 1000, channelCount: 1)
        for opening in [true, false] {
            let start: Int64 = opening ? 0 : 1000
            let decoder = reader(1000, .init(start: Double(start) / 1000, end: 2), duration: 3)
            let prefix = PCMChunk(channels: [Array(repeating: 2, count: 1000)], mediaStartFrame: 0, format: format)
            if !opening { _ = decoder.read(canPrepare: true) { .frames(prefix) } }
            let held = PCMChunk(channels: [Array(repeating: 1, count: 500)], mediaStartFrame: start, format: format)
            var timers = 0
            decoder.onWait = { _, _ in timers += 1 }
            decoder.playbackWanted = true
            _ = decoder.read(canPrepare: true) { .frames(held) }
            _ = decoder.read(canPrepare: true) { .waiting }
            if opening { _ = decoder.read(canPrepare: true) { .waiting } }
            XCTAssertEqual(timers, opening ? 1 : 0)
            XCTAssertEqual(decoder.expireWait(for: 0), opening)
            XCTAssertFalse(decoder.expireWait(for: 0))
            guard case .frames(let original)? = decoder.read(canPrepare: true, pull: { .eof }).output else {
                return XCTFail("Lost held audio")
            }
            XCTAssertEqual(original, held)
            guard case .eof? = decoder.read(canPrepare: true, pull: { .eof }).output else {
                return XCTFail("Replayed the same range twice")
            }
        }
    }

    func testRefillCanFinishDecodingPastTheFirstDeadlineButCannotStartANewWait() {
        let format = PCMFormat(sampleRate: 1000, channelCount: 1)
        func chunk(_ start: Int64) -> PCMChunk {
            PCMChunk(channels: [Array(repeating: 1, count: 500)], mediaStartFrame: start, format: format)
        }
        for secondGap in [false, true] {
            let decoder = reader(1000, .init(start: 0.5, end: 1.8), duration: 3)
            var timers = 0
            decoder.onWait = { _, _ in timers += 1 }
            decoder.playbackWanted = true
            _ = decoder.read(canPrepare: true) { .frames(chunk(0)) }
            _ = decoder.read(canPrepare: true) { .frames(chunk(500)) }
            _ = decoder.read(canPrepare: true, playableSeconds: 0.5) { .waiting }
            _ = decoder.read(canPrepare: true, playableSeconds: 0.4) { .frames(chunk(1000)) }
            XCTAssertFalse(decoder.expireWait(for: 500), "A stale timer interrupted active decoding")
            if secondGap {
                _ = decoder.read(canPrepare: true, playableSeconds: 0.4) { .waiting }
                guard case .frames(let original)? = decoder.read(canPrepare: true, pull: { .eof }).output else {
                    return XCTFail("Waiting past the original guard")
                }
                XCTAssertEqual(original, chunk(500))
            } else {
                let result = decoder.read(canPrepare: true, playableSeconds: 0.28) { .frames(chunk(1500)) }
                XCTAssertEqual(result.skipped, .init(start: 0.5, end: 1.8))
            }
            XCTAssertEqual(timers, 1)
        }
    }

    func testShortPausedPrerollCanRefillUntilPlayThenReplaysImmediatelyIfStillMissing() {
        let format = PCMFormat(sampleRate: 1000, channelCount: 1)
        let speech = PCMChunk(channels: [Array(repeating: 1, count: 100)], mediaStartFrame: 0, format: format)
        let ad = PCMChunk(channels: [Array(repeating: 2, count: 500)], mediaStartFrame: 100, format: format)
        let tail = PCMChunk(channels: [Array(repeating: 3, count: 600)], mediaStartFrame: 600, format: format)
        for refilled in [false, true] {
            let decoder = reader(1000, .init(start: 0.1, end: 1), duration: 2)
            decoder.onWait = { _, _ in XCTFail("No safe time for a wait during playback") }
            _ = decoder.read(canPrepare: true) { .frames(speech) }
            _ = decoder.read(canPrepare: true) { .frames(ad) }
            guard case .waiting? = decoder.read(canPrepare: true, playableSeconds: 0.1, pull: { .waiting }).output else {
                return XCTFail("Paused preroll abandoned the ad prematurely")
            }
            if refilled {
                XCTAssertEqual(decoder.read(canPrepare: true) { .frames(tail) }.skipped, .init(start: 0.1, end: 1))
            } else {
                decoder.playbackWanted = true
                _ = decoder.read(canPrepare: true, playableSeconds: 0.1) { .waiting }
                guard case .frames(let replay)? = decoder.read(canPrepare: true, pull: { .eof }).output else {
                    return XCTFail("Held audio did not resume")
                }
                XCTAssertEqual(replay, ad)
            }
        }
    }

    func testMidrollDeadlineLowBufferAndReadFailureReplayOnceWithSafeReason() {
        let format = PCMFormat(sampleRate: 1000, channelCount: 1)
        let prefix = PCMChunk(channels: [Array(repeating: 2, count: 1000)], mediaStartFrame: 0, format: format)
        let held = PCMChunk(channels: [Array(repeating: 1, count: 500)], mediaStartFrame: 1000, format: format)
        for reason in ["deadline", "low-buffer", "read-error"] {
            let decoder = reader(1000, .init(start: 1, end: 2), duration: 3)
            var details = [String]()
            var deadlines = [Double]()
            decoder.onLog = { what, _, fields in details.append("\(what)\(fields.text)") }
            decoder.onWait = { seconds, _ in deadlines.append(seconds) }
            decoder.playbackWanted = true
            _ = decoder.read(canPrepare: true) { .frames(prefix) }
            _ = decoder.read(canPrepare: true) { .frames(held) }
            if reason == "read-error" {
                _ = decoder.read(canPrepare: true, playableSeconds: 1) { .failure(URLError(.timedOut)) }
            } else {
                _ = decoder.read(canPrepare: true, playableSeconds: reason == "low-buffer" ? 0.3 : 1) { .waiting }
            }
            XCTAssertEqual(deadlines, reason == "deadline" ? [0.7] : [])
            XCTAssertFalse(decoder.expireWait(for: 0))
            XCTAssertEqual(decoder.expireWait(for: 1000, playableSeconds: 0.29), reason == "deadline")
            XCTAssertFalse(decoder.expireWait(for: 1000))
            guard case .frames(let replay)? = decoder.read(canPrepare: true, pull: { .eof }).output else {
                return XCTFail("Lost the original audio")
            }
            XCTAssertEqual(replay, held)
            let queued = reason == "deadline" ? "0.29" : reason == "low-buffer" ? "0.30" : "1.00"
            XCTAssertEqual(details, ["ad retained start=1.0 end=2.0 why=\(reason) queued=\(queued)"])
            let next = decoder.read(canPrepare: true) { .eof }
            if reason == "read-error" {
                guard case .failure? = next.output else { return XCTFail("Lost the source error") }
            } else {
                guard case .eof? = next.output else { return XCTFail("Duplicated retained audio") }
            }
        }
    }

    func testReaderClosingBreakUsesManifestEndOnlyAtVerifiedEOF() {
        for (rate, frames, duration) in [(44100.0, 44101, 1.0000625), (48000.0, 48048, 1.001)] {
            let interval = PreparedManifest.Interval(start: duration - 0.25, end: duration)
            let start = Int64((interval.start * rate).rounded(.up))
            let decoder = reader(rate, interval, duration: duration)
            let last = PCMChunk(channels: [Array(repeating: 1, count: frames - Int(start))], mediaStartFrame: start,
                                format: .init(sampleRate: rate, channelCount: 1))
            XCTAssertNil(decoder.read(canPrepare: true) { .frames(last) }.output)
            XCTAssertEqual(decoder.read(canPrepare: true) { .eof }.skipped?.end, duration)
            guard case .eof? = decoder.read(canPrepare: true, pull: { .eof }).output else {
                return XCTFail("A closing cut must not leave a frame behind")
            }
        }
    }
}
