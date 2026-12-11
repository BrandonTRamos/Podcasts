import AVFoundation
import CoreAudioTypes
import CoreMedia
import Foundation

/// Apple-frameworks-only sample-buffer PCM playback engine conforming to `PlaybackEngine`.
///
/// Pulls decoded PCM from a pluggable `PCMAudioSource` on a dedicated background serial decode queue,
/// shortens sustained silences via `LookaheadSilenceTrimmer`, optionally applies `VoiceBoostProcessor`
/// (with bit-identical bypass when off), packages monotonic Float32 `CMSampleBuffer`s, and feeds
/// `AVSampleBufferAudioRenderer` + `AVSampleBufferRenderSynchronizer` through `SampleBufferSink`
/// configured with `.timeDomain` pitch preservation across `0.5x`–`3.0x`.
///
/// Compiles on both macOS (`AppTests`) and iOS (`App`) with zero `UIKit`, `Capacitor`, or `AVAudioSession` imports.
@MainActor
final class SampleBufferPlaybackEngine: PlaybackEngine {
    nonisolated static let defaultTargetBufferDepthSeconds: Double = 1.2
    nonisolated static let defaultPeriodicIntervalSeconds: Double = 0.5
    nonisolated static let readChunkFrames: Int = 4096

    let kind: PlaybackEngineKind = .sampleBuffer
    var callbacks = PlaybackEngineCallbacks()

    private let decodeQueue = DispatchQueue(label: "com.tincan.audio.sample-buffer.decode", qos: .userInitiated)
    private let sink: any SampleBufferSink
    private let shared = SharedState()
    private let worker: DecodeWorker

    private var currentSource: PlaybackEngineSource?
    private var currentGeneration: Int = 0
    private var baseSpeed: Float = 1.0
    private var effects = PlaybackEngineEffects(voiceBoost: false, smartSpeed: true)

    private(set) var isReady: Bool = false
    private(set) var hasLoadedMedia: Bool = false
    private(set) var hasFailedLoad: Bool = false
    private(set) var transportStatus: PlaybackEngineTransportStatus = .paused
    private(set) var isOutOfAudio: Bool = false
    private(set) var isRateNonZero: Bool = false
    private(set) var duration: Double?

    var currentTime: Double {
        guard hasLoadedMedia else { return .nan }
        let renderSeconds = sink.currentTime.seconds
        return shared.monotonicMediaTime(forRenderTime: renderSeconds)
    }

    var bufferedSeconds: Double? {
        guard hasLoadedMedia else { return nil }
        return shared.bufferedSeconds
    }

    var chapterAsset: AVAsset? {
        currentSource.map { AVURLAsset(url: $0.url) }
    }

    var loadedURL: URL? {
        currentSource?.url
    }

    init(
        sink: (any SampleBufferSink)? = nil,
        sourceFactory: @escaping PCMAudioSourceFactory = SampleBufferPlaybackEngine.defaultSourceFactory,
        targetBufferDepthSeconds: Double = SampleBufferPlaybackEngine.defaultTargetBufferDepthSeconds,
        periodicIntervalSeconds: Double = SampleBufferPlaybackEngine.defaultPeriodicIntervalSeconds
    ) {
        let resolvedSink = sink ?? AVSampleBufferSink()
        self.sink = resolvedSink
        let worker = DecodeWorker(
            queue: decodeQueue,
            sink: resolvedSink,
            sourceFactory: sourceFactory,
            shared: shared,
            targetBufferDepthSeconds: targetBufferDepthSeconds,
            periodicIntervalSeconds: periodicIntervalSeconds
        )
        self.worker = worker
        attachWorkerCallbacks()
    }

    deinit {
        shared.cancelActiveSourceIO()
        let worker = self.worker
        decodeQueue.async {
            worker.tearDown()
        }
    }

    /// Default source factory: local downloaded files use `LocalFilePCMSource`; remote `https` streams
    /// use `StreamingPCMSource` backed by `ProgressiveHTTPByteSource`.
    nonisolated static let defaultSourceFactory: PCMAudioSourceFactory = { source in
        if source.isCopy || source.url.isFileURL {
            return LocalFilePCMSource(url: source.url)
        }
        return StreamingPCMSource(url: source.url)
    }

    /// Maps `VoiceBoostProcessor.ProcessorError` to sanitized log details matching `AVQueuePlaybackEngine`.
    nonisolated static func voiceBoostPrepareFailureLogDetails(
        for error: Error,
        from: LogValue
    ) -> LogDetails {
        if let processorError = error as? VoiceBoostProcessor.ProcessorError {
            switch processorError {
            case .invalidFormat:
                return ["why": "unsupported-format", "from": from, "engine": "sample-buffer"]
            case .componentNotFound(let subType):
                return [
                    "why": "component-not-found",
                    "component": .whole(Int(subType)),
                    "from": from,
                    "engine": "sample-buffer"
                ]
            case .audioUnitFailure(let status):
                let osError = NSError(domain: NSOSStatusErrorDomain, code: Int(status))
                return [
                    "why": "audio-unit",
                    "error": .failure(Failure(osError)),
                    "from": from,
                    "engine": "sample-buffer"
                ]
            }
        }
        return ["error": .failure(Failure(error)), "from": from, "engine": "sample-buffer"]
    }

    // MARK: - PlaybackEngine commands

    func load(source: PlaybackEngineSource, at position: Double, generation: Int) {
        let start = position.isFinite ? max(position, 0) : 0
        shared.cancelActiveSourceIO()
        currentSource = source
        currentGeneration = generation
        hasLoadedMedia = true
        isReady = false
        hasFailedLoad = false
        transportStatus = .paused
        isOutOfAudio = false
        isRateNonZero = false
        duration = nil

        let epoch = shared.beginEpoch(anchorMediaTime: start)
        let speed = baseSpeed
        let currentEffects = effects
        let worker = self.worker
        decodeQueue.async {
            worker.load(
                source: source,
                at: start,
                generation: generation,
                epoch: epoch,
                baseSpeed: speed,
                effects: currentEffects
            )
        }
    }

    func play(atRate baseSpeed: Float) {
        if baseSpeed.isFinite, baseSpeed > 0 {
            self.baseSpeed = baseSpeed
        }
        guard hasLoadedMedia else { return }
        let speed = self.baseSpeed
        let generation = currentGeneration
        if !isReady {
            transportStatus = .waiting
            isRateNonZero = false
        }
        let worker = self.worker
        decodeQueue.async {
            worker.play(atRate: speed, generation: generation)
        }
    }

    func pause() {
        transportStatus = .paused
        isOutOfAudio = false
        isRateNonZero = false
        let worker = self.worker
        decodeQueue.async {
            worker.pause()
        }
    }

    func seek(to seconds: Double, completion: @escaping @MainActor (Bool) -> Void) {
        guard hasLoadedMedia else {
            completion(false)
            return
        }
        let target = seconds.isFinite ? max(seconds, 0) : 0
        shared.cancelActiveSourceSeekIO()
        let generation = currentGeneration
        let epoch = shared.beginEpoch(anchorMediaTime: target)
        let worker = self.worker
        decodeQueue.async {
            worker.seek(to: target, generation: generation, epoch: epoch) { finished in
                DispatchQueue.main.async {
                    completion(finished)
                }
            }
        }
    }

    func setBaseSpeed(_ baseSpeed: Float) {
        guard baseSpeed.isFinite, baseSpeed > 0 else { return }
        self.baseSpeed = baseSpeed
        let worker = self.worker
        decodeQueue.async {
            worker.setBaseSpeed(baseSpeed)
        }
    }

    func setAudioEffects(_ effects: PlaybackEngineEffects) {
        let voiceBoostChanged = effects.voiceBoost != self.effects.voiceBoost
        self.effects = effects
        let worker = self.worker
        decodeQueue.async {
            worker.setAudioEffects(effects, voiceBoostChanged: voiceBoostChanged)
        }
    }

    func prepareForReplacement() {
        pause()
    }

    func unload() {
        shared.cancelActiveSourceIO()
        currentSource = nil
        currentGeneration += 1
        hasLoadedMedia = false
        isReady = false
        hasFailedLoad = false
        transportStatus = .paused
        isOutOfAudio = false
        isRateNonZero = false
        duration = nil

        let epoch = shared.beginEpoch(anchorMediaTime: 0)
        let worker = self.worker
        decodeQueue.async {
            worker.unload(epoch: epoch)
        }
    }

    func resetAfterMediaServicesReset() {
        shared.cancelActiveSourceIO()
        currentSource = nil
        currentGeneration += 1
        hasLoadedMedia = false
        isReady = false
        hasFailedLoad = false
        transportStatus = .paused
        isOutOfAudio = false
        isRateNonZero = false
        duration = nil

        let epoch = shared.beginEpoch(anchorMediaTime: 0)
        let worker = self.worker
        decodeQueue.async {
            worker.resetAfterMediaServicesReset(epoch: epoch)
        }
    }

    func takeStretchSummary(at date: Date) -> PlaybackEngineStretchSummary? {
        shared.takeStretchSummary()
    }

    // MARK: - Worker callback bridging to @MainActor

    private func attachWorkerCallbacks() {
        worker.onReady = { [weak self] generation, info, at in
            DispatchQueue.main.async {
                guard let self, generation == self.currentGeneration, self.hasLoadedMedia else { return }
                self.isReady = true
                if let dur = info.duration, dur.isFinite, dur > 0 {
                    self.duration = dur
                }
                self.callbacks.onReady?(generation, info, at)
            }
        }
        worker.onDurationChanged = { [weak self] generation, duration in
            DispatchQueue.main.async {
                guard let self, generation == self.currentGeneration, self.hasLoadedMedia else { return }
                self.duration = duration
                self.callbacks.onDurationChanged?(generation, duration)
            }
        }
        worker.onStatusChanged = { [weak self] generation, status, isOutOfAudio, pausedItself, at in
            DispatchQueue.main.async {
                guard let self, generation == self.currentGeneration, self.hasLoadedMedia else { return }
                self.transportStatus = status
                self.isOutOfAudio = isOutOfAudio
                self.isRateNonZero = status == .playing
                self.callbacks.onStatusChanged?(generation, status, isOutOfAudio, pausedItself, at)
            }
        }
        worker.onPeriodicPosition = { [weak self] generation, seconds in
            DispatchQueue.main.async {
                guard let self, generation == self.currentGeneration, self.hasLoadedMedia else { return }
                self.callbacks.onPeriodicPosition?(generation, seconds)
            }
        }
        worker.onEnded = { [weak self] generation, at in
            DispatchQueue.main.async {
                guard let self else { return }
                if generation == self.currentGeneration {
                    self.transportStatus = .paused
                    self.isOutOfAudio = false
                    self.isRateNonZero = false
                }
                self.callbacks.onEnded?(generation, at)
            }
        }
        worker.onFailed = { [weak self] generation, error, at in
            DispatchQueue.main.async {
                guard let self, generation == self.currentGeneration, self.hasLoadedMedia else { return }
                self.hasFailedLoad = true
                self.transportStatus = .paused
                self.isOutOfAudio = false
                self.isRateNonZero = false
                self.callbacks.onFailed?(generation, error, at)
            }
        }
        worker.onStalled = { [weak self] generation, at in
            DispatchQueue.main.async {
                guard let self, generation == self.currentGeneration, self.hasLoadedMedia else { return }
                self.callbacks.onStalled?(generation, at)
            }
        }
        worker.onNetworkError = { [weak self] generation, failure, at in
            DispatchQueue.main.async {
                guard let self, generation == self.currentGeneration, self.hasLoadedMedia else { return }
                self.callbacks.onNetworkError?(generation, failure, at)
            }
        }
        worker.onFallbackToStandard = { [weak self] generation, reason, at in
            DispatchQueue.main.async {
                guard let self, generation == self.currentGeneration, self.hasLoadedMedia else { return }
                self.callbacks.onFallbackToStandard?(generation, reason, at)
            }
        }
        worker.onLog = { [weak self] what, at, details in
            DispatchQueue.main.async {
                self?.callbacks.onLog?(what, at, details)
            }
        }
    }
}

// MARK: - Thread-safe shared timeline & stretch summary state

private final class SharedState: @unchecked Sendable {
    private let lock = NSLock()
    private var activeEpoch: UInt64 = 0
    private var timelineMap = RenderTimelineMap()
    private var anchorMediaTime: Double = 0
    private var _bufferedSeconds: Double?
    private var activeSource: (any PCMAudioSource)?

    private var stats = SmartSpeedStats()

    var bufferedSeconds: Double? {
        lock.withLock { _bufferedSeconds }
    }

    func setActiveSource(_ source: (any PCMAudioSource)?) {
        lock.withLock {
            activeSource = source
        }
    }

    func cancelActiveSourceIO() {
        let source = lock.withLock { activeSource }
        source?.cancelPendingIO()
    }

    func cancelActiveSourceSeekIO() {
        let source = lock.withLock { activeSource }
        source?.cancelPendingSeekIO()
    }

    func currentEpoch() -> UInt64 {
        lock.withLock { activeEpoch }
    }

    @discardableResult
    func beginEpoch(anchorMediaTime: Double) -> UInt64 {
        lock.withLock {
            activeEpoch &+= 1
            timelineMap.clear()
            self.anchorMediaTime = anchorMediaTime.isFinite ? max(anchorMediaTime, 0) : 0
            return activeEpoch
        }
    }

    func updateAnchor(_ mediaTime: Double, ifEpoch epoch: UInt64) {
        lock.withLock {
            guard epoch == activeEpoch, mediaTime.isFinite else { return }
            anchorMediaTime = max(mediaTime, 0)
        }
    }

    func appendTimeline(
        renderStartFrame: Int64,
        frameCount: Int64,
        mediaStartFrame: Int64,
        sampleRate: Double,
        epoch: UInt64
    ) {
        lock.withLock {
            guard epoch == activeEpoch else { return }
            timelineMap.append(
                renderStartFrame: renderStartFrame,
                frameCount: frameCount,
                mediaStartFrame: mediaStartFrame,
                sampleRate: sampleRate
            )
        }
    }

    func pruneTimeline(beforeRenderTime renderTime: Double, epoch: UInt64) {
        lock.withLock {
            guard epoch == activeEpoch else { return }
            timelineMap.prune(beforeRenderTime: renderTime, keepMarginSeconds: 5.0)
        }
    }

    /// Pure non-mutating lookup used for automatic-flush recovery and live Voice Boost re-anchoring.
    func mediaTime(forRenderTime renderTime: Double) -> Double {
        lock.withLock {
            timelineMap.mediaTime(forRenderTime: renderTime) ?? anchorMediaTime
        }
    }

    /// Monotonic playback query used by `currentTime` and periodic position ticks.
    func monotonicMediaTime(forRenderTime renderTime: Double) -> Double {
        lock.withLock {
            timelineMap.monotonicMediaTime(forRenderTime: renderTime) ?? anchorMediaTime
        }
    }

    func setBufferedSeconds(_ value: Double?) {
        lock.withLock {
            _bufferedSeconds = value
        }
    }

    func recordPlayed() {
        lock.withLock {
            stats.recordPlayed(engine: .sampleBuffer)
        }
    }

    func recordTrim(trimmedFrames: Int64, sampleRate: Double, cuts: Int) {
        guard trimmedFrames > 0 || cuts > 0 else { return }
        lock.withLock {
            stats.recordTrim(trimmedFrames: trimmedFrames, sampleRate: sampleRate, cuts: cuts)
        }
    }

    func recordUnderrun() {
        lock.withLock {
            stats.recordUnderrun()
        }
    }

    func recordAutoFlush() {
        lock.withLock {
            stats.recordAutoFlush()
        }
    }

    func takeStretchSummary() -> PlaybackEngineStretchSummary? {
        lock.withLock {
            stats.takeSummary(defaultEngine: .sampleBuffer)
        }
    }
}

// MARK: - Background serial decode, trim, Voice Boost, and enqueue worker

private final class DecodeWorker: @unchecked Sendable {
    private static let maxPullIterationsPerPump = 128
    private static let refillTimerIntervalMs = 200

    private let queue: DispatchQueue
    private let sink: any SampleBufferSink
    private let sourceFactory: PCMAudioSourceFactory
    private let shared: SharedState
    private let targetBufferDepthSeconds: Double
    private let periodicIntervalSeconds: Double

    private var source: (any PCMAudioSource)?
    private var loadedEngineSource: PlaybackEngineSource?
    private var isLocalFile: Bool = false
    private var suppressNextReadyCallback: Bool = false
    private var trimmer: LookaheadSilenceTrimmer?
    private let voiceBoost = VoiceBoostProcessor()
    private var isVoiceBoostPrepared: Bool = false
    private var currentFormat: PCMFormat?
    private var formatDescription: CMAudioFormatDescription?
    private var renderTimescale: CMTimeScale = 48_000

    private var activeGeneration: Int = 0
    private var activeEpoch: UInt64 = 0
    private var baseSpeed: Float = 1.0
    private var voiceBoostEnabled: Bool = false
    private var smartSpeedEnabled: Bool = true

    private var isSourceReady: Bool = false
    private var isPlayingWanted: Bool = false
    private var isSynchronizerPlaying: Bool = false
    private var isRequestingMediaData: Bool = false
    private var reachedSourceEOF: Bool = false
    private var isWaitingForSource: Bool = false
    private var hasEmittedEOF: Bool = false
    private var eofPendingOnPlay: Bool = false
    private var pendingStartSeconds: Double = 0
    private var nextRenderFrame: Int64 = 0

    private var boundaryObserverToken: Any?
    private var periodicObserverToken: Any?
    private var refillTimer: DispatchSourceTimer?

    /// Reusable non-interleaved Float32 scratch storage and `AudioBufferList` owned strictly on `queue`.
    private let scratch = PCMScratchBuffer()

    // Worker-to-engine callbacks (invoked from `queue`, hopped to `@MainActor` by `SampleBufferPlaybackEngine`).
    var onReady: ((Int, PlaybackEngineReadyInfo, Date) -> Void)?
    var onDurationChanged: ((Int, Double) -> Void)?
    var onStatusChanged: ((Int, PlaybackEngineTransportStatus, Bool, Bool, Date) -> Void)?
    var onPeriodicPosition: ((Int, Double) -> Void)?
    var onEnded: ((Int, Date) -> Void)?
    var onFailed: ((Int, Error?, Date) -> Void)?
    var onStalled: ((Int, Date) -> Void)?
    var onNetworkError: ((Int, Failure, Date) -> Void)?
    var onFallbackToStandard: ((Int, PlaybackEngineFallbackReason, Date) -> Void)?
    var onLog: ((StaticString, Date, LogDetails) -> Void)?

    init(
        queue: DispatchQueue,
        sink: any SampleBufferSink,
        sourceFactory: @escaping PCMAudioSourceFactory,
        shared: SharedState,
        targetBufferDepthSeconds: Double,
        periodicIntervalSeconds: Double
    ) {
        self.queue = queue
        self.sink = sink
        self.sourceFactory = sourceFactory
        self.shared = shared
        self.targetBufferDepthSeconds = max(targetBufferDepthSeconds, 0.25)
        self.periodicIntervalSeconds = max(periodicIntervalSeconds, 0.1)

        sink.onAutomaticFlush = { [weak self] flushTime in
            self?.queue.async {
                self?.handleAutomaticFlush(at: flushTime)
            }
        }
        sink.onFailure = { [weak self] error in
            self?.queue.async {
                self?.handleRendererFailure(error)
            }
        }
    }

    deinit {
        scratch.release()
    }

    // MARK: - Commands (all called strictly on `queue`)

    func load(
        source engineSource: PlaybackEngineSource,
        at position: Double,
        generation: Int,
        epoch: UInt64,
        baseSpeed: Float,
        effects: PlaybackEngineEffects
    ) {
        stopPlaybackAndFlush(clearSource: true)

        activeGeneration = generation
        activeEpoch = epoch
        self.baseSpeed = baseSpeed
        voiceBoostEnabled = effects.voiceBoost
        smartSpeedEnabled = effects.smartSpeed
        pendingStartSeconds = position
        loadedEngineSource = engineSource
        isLocalFile = engineSource.isCopy || engineSource.url.isFileURL
        suppressNextReadyCallback = false

        let newSource = sourceFactory(engineSource)
        self.source = newSource
        shared.setActiveSource(newSource)
        attachSourceCallbacks(to: newSource, generation: generation)

        switch newSource.open(at: position) {
        case .ready(let format, let duration, let actualStart):
            completeSourceReady(
                format: format,
                duration: duration,
                actualStartSeconds: actualStart,
                generation: generation,
                epoch: epoch
            )
        case .pending:
            isSourceReady = false
            isWaitingForSource = true
        case .fallback(let reason):
            stopPlaybackAndFlush(clearSource: true)
            onFallbackToStandard?(generation, reason, Date())
        case .failure(let error):
            stopPlaybackAndFlush(clearSource: true)
            onFailed?(generation, error, Date())
        }
    }

    func play(atRate speed: Float, generation: Int) {
        guard generation == activeGeneration else { return }
        if speed.isFinite, speed > 0 {
            baseSpeed = speed
            trimmer?.setBaseSpeed(speed)
        }
        isPlayingWanted = true
        shared.recordPlayed()

        if source == nil, hasEmittedEOF, loadedEngineSource != nil {
            let epoch = shared.beginEpoch(anchorMediaTime: 0)
            reopenSourceAfterEOF(at: 0, generation: generation, epoch: epoch, completion: nil)
            return
        }

        guard isSourceReady else {
            onStatusChanged?(generation, .waiting, isWaitingForSource, false, Date())
            return
        }

        if eofPendingOnPlay {
            eofPendingOnPlay = false
            emitEOF(generation: generation, epoch: activeEpoch, finalRenderEnd: CMTime(value: nextRenderFrame, timescale: renderTimescale))
            return
        }

        if !reachedSourceEOF {
            startRequestingMediaDataIfNeeded(generation: generation, epoch: activeEpoch)
            pumpBuffers(generation: generation, epoch: activeEpoch)
        }

        if isWaitingForSource && enqueuedAheadSeconds() <= 0.05 {
            isSynchronizerPlaying = false
            sink.setRate(0, time: .invalid)
            onStatusChanged?(generation, .waiting, true, false, Date())
            return
        }

        guard !isSynchronizerPlaying else { return }
        if nextRenderFrame > 0 || reachedSourceEOF {
            isSynchronizerPlaying = true
            sink.setRate(baseSpeed, time: .invalid)
            armRefillTimerIfNeeded(generation: generation, epoch: activeEpoch)
            onStatusChanged?(generation, .playing, false, false, Date())
        }
    }

    func pause() {
        let wasActive = isPlayingWanted || isSynchronizerPlaying
        let generation = activeGeneration
        isPlayingWanted = false
        isSynchronizerPlaying = false
        cancelRefillTimer()
        sink.setRate(0, time: .invalid)
        if wasActive, generation > 0 {
            onStatusChanged?(generation, .paused, false, false, Date())
        }
    }

    func seek(
        to targetSeconds: Double,
        generation: Int,
        epoch: UInt64,
        completion: @escaping @Sendable (Bool) -> Void
    ) {
        guard generation == activeGeneration, currentFormat != nil else {
            completion(false)
            return
        }
        if source == nil {
            guard hasEmittedEOF, loadedEngineSource != nil else {
                completion(false)
                return
            }
            reopenSourceAfterEOF(at: targetSeconds, generation: generation, epoch: epoch, completion: completion)
            return
        }
        if !isSourceReady {
            guard suppressNextReadyCallback else {
                completion(false)
                return
            }
            activeEpoch = epoch
            pendingStartSeconds = targetSeconds
            shared.updateAnchor(targetSeconds, ifEpoch: epoch)
            completion(true)
            return
        }
        guard let source else {
            completion(false)
            return
        }
        activeEpoch = epoch
        cancelRefillTimer()
        removeBoundaryObserver()
        stopRequestingMediaDataIfNeeded()
        sink.setRate(0, time: .invalid)
        sink.flush()
        isSynchronizerPlaying = false
        reachedSourceEOF = false
        isWaitingForSource = false
        hasEmittedEOF = false
        eofPendingOnPlay = false
        trimmer?.reset()
        voiceBoost.reset()

        switch source.seek(to: targetSeconds) {
        case .ready(let actualSeconds):
            nextRenderFrame = 0
            let zero = CMTime(value: 0, timescale: renderTimescale)
            sink.setRate(0, time: zero)
            shared.updateAnchor(actualSeconds, ifEpoch: epoch)
            shared.setBufferedSeconds(source.bufferedSeconds(from: actualSeconds))

            startRequestingMediaDataIfNeeded(generation: generation, epoch: epoch)
            pumpBuffers(generation: generation, epoch: epoch)

            if isPlayingWanted {
                if eofPendingOnPlay {
                    eofPendingOnPlay = false
                    emitEOF(generation: generation, epoch: epoch, finalRenderEnd: CMTime(value: nextRenderFrame, timescale: renderTimescale))
                } else if !isSynchronizerPlaying && nextRenderFrame > 0 && (!isWaitingForSource || enqueuedAheadSeconds() > 0.05) {
                    isSynchronizerPlaying = true
                    sink.setRate(baseSpeed, time: zero)
                    armRefillTimerIfNeeded(generation: generation, epoch: epoch)
                    onStatusChanged?(generation, .playing, false, false, Date())
                } else if isWaitingForSource && !isSynchronizerPlaying {
                    onStatusChanged?(generation, .waiting, true, false, Date())
                }
            }
            completion(true)

        case .pending(let pendingTarget):
            nextRenderFrame = 0
            let zero = CMTime(value: 0, timescale: renderTimescale)
            sink.setRate(0, time: zero)
            shared.updateAnchor(pendingTarget, ifEpoch: epoch)
            isWaitingForSource = true
            if isPlayingWanted {
                onStatusChanged?(generation, .waiting, true, false, Date())
            }
            completion(true)

        case .fallback(let reason):
            stopPlaybackAndFlush(clearSource: true)
            onFallbackToStandard?(generation, reason, Date())
            completion(false)

        case .failure(let error):
            stopPlaybackAndFlush(clearSource: true)
            onFailed?(generation, error, Date())
            completion(false)
        }
    }

    func setBaseSpeed(_ speed: Float) {
        guard speed.isFinite, speed > 0 else { return }
        baseSpeed = speed
        trimmer?.setBaseSpeed(speed)
        if isSynchronizerPlaying {
            sink.setRate(speed, time: .invalid)
        }
    }

    func setAudioEffects(_ effects: PlaybackEngineEffects, voiceBoostChanged: Bool) {
        voiceBoostEnabled = effects.voiceBoost
        smartSpeedEnabled = effects.smartSpeed
        guard voiceBoostChanged, isSourceReady, source != nil, currentFormat != nil else { return }

        if isLocalFile {
            // For local files, flush and re-enqueue from exact current media time via frame-accurate
            // ExtAudioFileSeek so live Voice Boost toggles take effect immediately.
            let currentRenderSeconds = sink.currentTime.seconds
            let exactMediaTime = shared.mediaTime(forRenderTime: currentRenderSeconds)
            reanchorAndRefill(atMediaTime: exactMediaTime)
        } else {
            // For remote streams, reset Voice Boost DSP state and apply live to subsequent decoded chunks
            // within the shallow buffer without issuing a seek (avoids VBR jumps & non-Range fallbacks).
            voiceBoost.reset()
        }
    }

    func unload(epoch: UInt64) {
        activeEpoch = epoch
        activeGeneration = 0
        stopPlaybackAndFlush(clearSource: true)
    }

    func resetAfterMediaServicesReset(epoch: UInt64) {
        activeEpoch = epoch
        activeGeneration = 0
        stopPlaybackAndFlush(clearSource: true)
        removePeriodicObserver()
        sink.rebuild()
        currentFormat = nil
        formatDescription = nil
        trimmer = nil
        voiceBoost.tearDown()
        isVoiceBoostPrepared = false
    }

    func tearDown() {
        stopPlaybackAndFlush(clearSource: true)
        removePeriodicObserver()
        sink.onAutomaticFlush = nil
        sink.onFailure = nil
        voiceBoost.tearDown()
        isVoiceBoostPrepared = false
        scratch.release()
    }

    // MARK: - Pipeline setup & pump loop

    private func attachSourceCallbacks(to audioSource: any PCMAudioSource, generation: Int) {
        audioSource.onDataAvailable = { [weak self] in
            guard let self else { return }
            self.queue.async { [weak self] in
                guard let self, self.activeGeneration == generation else { return }
                self.handleSourceDataAvailable(generation: generation)
            }
        }
        audioSource.onDurationUpdated = { [weak self] duration in
            guard let self else { return }
            self.queue.async { [weak self] in
                guard let self, self.activeGeneration == generation, duration.isFinite, duration > 0 else { return }
                self.onDurationChanged?(generation, duration)
            }
        }
        audioSource.onNetworkError = { [weak self] failure in
            guard let self else { return }
            self.queue.async { [weak self] in
                guard let self, self.activeGeneration == generation else { return }
                self.onNetworkError?(generation, failure, Date())
            }
        }
    }

    private func handleSourceDataAvailable(generation: Int) {
        guard generation == activeGeneration, let source else { return }
        if !isSourceReady {
            switch source.pollOpen(requestedStartSeconds: pendingStartSeconds) {
            case .ready(let format, let duration, let actualStart):
                completeSourceReady(
                    format: format,
                    duration: duration,
                    actualStartSeconds: actualStart,
                    generation: generation,
                    epoch: activeEpoch
                )
            case .pending:
                break
            case .fallback(let reason):
                stopPlaybackAndFlush(clearSource: true)
                onFallbackToStandard?(generation, reason, Date())
            case .failure(let error):
                stopPlaybackAndFlush(clearSource: true)
                onFailed?(generation, error, Date())
            }
            return
        }

        let wasWaiting = isWaitingForSource
        isWaitingForSource = false
        if !reachedSourceEOF {
            startRequestingMediaDataIfNeeded(generation: generation, epoch: activeEpoch)
            pumpBuffers(generation: generation, epoch: activeEpoch)
        }
        if wasWaiting, isPlayingWanted, !isSynchronizerPlaying, !hasEmittedEOF {
            if eofPendingOnPlay {
                eofPendingOnPlay = false
                emitEOF(generation: generation, epoch: activeEpoch, finalRenderEnd: CMTime(value: nextRenderFrame, timescale: renderTimescale))
            } else if nextRenderFrame > 0 && (!isWaitingForSource || enqueuedAheadSeconds() > 0.05) {
                isSynchronizerPlaying = true
                sink.setRate(baseSpeed, time: .invalid)
                armRefillTimerIfNeeded(generation: generation, epoch: activeEpoch)
                onStatusChanged?(generation, .playing, false, false, Date())
            }
        }
    }

    private func completeSourceReady(
        format: PCMFormat,
        duration: Double?,
        actualStartSeconds: Double,
        generation: Int,
        epoch: UInt64
    ) {
        guard generation == activeGeneration, epoch == activeEpoch else { return }
        configurePipeline(for: format)

        isSourceReady = true
        isWaitingForSource = false
        reachedSourceEOF = false
        hasEmittedEOF = false
        eofPendingOnPlay = false
        nextRenderFrame = 0

        let zero = CMTime(value: 0, timescale: renderTimescale)
        sink.setRate(0, time: zero)
        shared.updateAnchor(actualStartSeconds, ifEpoch: epoch)
        shared.setBufferedSeconds(source?.bufferedSeconds(from: actualStartSeconds))

        installPeriodicObserverIfNeeded()
        startRequestingMediaDataIfNeeded(generation: generation, epoch: epoch)
        pumpBuffers(generation: generation, epoch: epoch)

        let shouldEmitReady = !suppressNextReadyCallback
        suppressNextReadyCallback = false
        if shouldEmitReady {
            let readyInfo = PlaybackEngineReadyInfo(
                duration: duration,
                canPlayFastForward: true,
                canPlaySlowForward: true,
                isPositionedAtStart: true
            )
            onReady?(generation, readyInfo, Date())
        } else if let duration, duration.isFinite, duration > 0 {
            onDurationChanged?(generation, duration)
        }

        // If `play(atRate:)` arrived before the source became ready (e.g. start at 0 or async stream), start now.
        if isPlayingWanted && !hasEmittedEOF {
            if eofPendingOnPlay {
                eofPendingOnPlay = false
                emitEOF(generation: generation, epoch: epoch, finalRenderEnd: CMTime(value: nextRenderFrame, timescale: renderTimescale))
            } else if !isSynchronizerPlaying && nextRenderFrame > 0 && (!isWaitingForSource || enqueuedAheadSeconds() > 0.05) {
                isSynchronizerPlaying = true
                sink.setRate(baseSpeed, time: zero)
                armRefillTimerIfNeeded(generation: generation, epoch: epoch)
                onStatusChanged?(generation, .playing, false, false, Date())
            } else if isWaitingForSource && !isSynchronizerPlaying {
                onStatusChanged?(generation, .waiting, true, false, Date())
            }
        }
    }

    private func configurePipeline(for format: PCMFormat) {
        if currentFormat != format {
            sink.prepare(for: format)
            currentFormat = format
            renderTimescale = CMTimeScale(max(1, Int32(format.sampleRate.rounded())))
            formatDescription = try? PCMSampleBufferBuilder.makeFormatDescription(for: format)
            trimmer = LookaheadSilenceTrimmer(format: format, baseSpeed: baseSpeed)

            do {
                try voiceBoost.prepare(
                    sampleRate: format.sampleRate,
                    channelCount: format.channelCount,
                    maxFrames: UInt32(SampleBufferPlaybackEngine.readChunkFrames)
                )
                isVoiceBoostPrepared = true
            } catch {
                isVoiceBoostPrepared = false
                let from: LogValue = isLocalFile ? "stored" : "stream"
                onLog?(
                    "audio effects not prepared",
                    Date(),
                    SampleBufferPlaybackEngine.voiceBoostPrepareFailureLogDetails(for: error, from: from)
                )
            }
        } else {
            trimmer?.setBaseSpeed(baseSpeed)
            trimmer?.reset()
            voiceBoost.reset()
        }
    }

    private func pumpBuffers(generation: Int, epoch: UInt64) {
        guard generation == activeGeneration,
              epoch == activeEpoch,
              let source,
              let format = currentFormat,
              let trimmer,
              !reachedSourceEOF else {
            return
        }

        var iterations = 0
        while sink.isReadyForMoreMediaData,
              enqueuedAheadSeconds() < targetBufferDepthSeconds,
              !reachedSourceEOF,
              iterations < Self.maxPullIterationsPerPump {
            iterations += 1
            switch source.read(maxFrames: SampleBufferPlaybackEngine.readChunkFrames) {
            case .frames(let chunk):
                isWaitingForSource = false
                let blocks = smartSpeedEnabled ? trimmer.process(chunk) : [TrimmedPCMBlock.passthrough(chunk)]
                for block in blocks {
                    guard generation == activeGeneration, epoch == activeEpoch else { return }
                    enqueueBlock(block, format: format, generation: generation, epoch: epoch)
                }

            case .eof:
                reachedSourceEOF = true
                isWaitingForSource = false
                let tailBlocks = smartSpeedEnabled ? trimmer.flush() : []
                for block in tailBlocks {
                    guard generation == activeGeneration, epoch == activeEpoch else { return }
                    enqueueBlock(block, format: format, generation: generation, epoch: epoch)
                }
                stopRequestingMediaDataIfNeeded()
                cancelRefillTimer()
                scheduleEOFObserver(generation: generation, epoch: epoch)
                return

            case .waiting:
                isWaitingForSource = true
                if isSynchronizerPlaying && enqueuedAheadSeconds() <= 0.05 {
                    shared.recordUnderrun()
                    isSynchronizerPlaying = false
                    sink.setRate(0, time: .invalid)
                    let now = Date()
                    onStatusChanged?(generation, .waiting, true, false, now)
                    onStalled?(generation, now)
                }
                break

            case .fallback(let reason):
                stopPlaybackAndFlush(clearSource: true)
                onFallbackToStandard?(generation, reason, Date())
                return

            case .failure(let error):
                stopPlaybackAndFlush(clearSource: true)
                onFailed?(generation, error, Date())
                return
            }

            if isWaitingForSource {
                break
            }
        }

        let currentRenderSeconds = max(sink.currentTime.seconds.isFinite ? sink.currentTime.seconds : 0, 0)
        let currentMediaSeconds = shared.mediaTime(forRenderTime: currentRenderSeconds)
        shared.setBufferedSeconds(source.bufferedSeconds(from: currentMediaSeconds))
        shared.pruneTimeline(beforeRenderTime: currentRenderSeconds, epoch: epoch)

        if !reachedSourceEOF && !isWaitingForSource {
            if iterations >= Self.maxPullIterationsPerPump && sink.isReadyForMoreMediaData && enqueuedAheadSeconds() < targetBufferDepthSeconds {
                // Yield to allow pause/seek commands to interleave cleanly across very long silences.
                queue.async { [weak self] in
                    self?.pumpBuffers(generation: generation, epoch: epoch)
                }
            } else if enqueuedAheadSeconds() >= targetBufferDepthSeconds && isSynchronizerPlaying {
                armRefillTimerIfNeeded(generation: generation, epoch: epoch)
            }
        }

        if isPlayingWanted && !isSynchronizerPlaying && !hasEmittedEOF && nextRenderFrame > 0 && (!isWaitingForSource || enqueuedAheadSeconds() > 0.05) {
            isSynchronizerPlaying = true
            sink.setRate(baseSpeed, time: .invalid)
            armRefillTimerIfNeeded(generation: generation, epoch: epoch)
            onStatusChanged?(generation, .playing, false, false, Date())
        }
    }

    private func enqueueBlock(
        _ block: TrimmedPCMBlock,
        format: PCMFormat,
        generation: Int,
        epoch: UInt64
    ) {
        shared.recordTrim(
            trimmedFrames: block.trimmedFrames,
            sampleRate: format.sampleRate,
            cuts: block.cutCount
        )
        let frameCount = block.frameCount
        guard frameCount > 0 else { return }

        guard let bufferList = scratch.load(channels: block.channels, frameCount: frameCount) else { return }

        if voiceBoostEnabled && isVoiceBoostPrepared {
            voiceBoost.process(
                bufferList: bufferList,
                frameCount: UInt32(frameCount),
                enabled: true
            )
        }

        let pts = CMTime(value: nextRenderFrame, timescale: renderTimescale)
        do {
            let sampleBuffer = try PCMSampleBufferBuilder.makeSampleBuffer(
                bufferList: UnsafePointer(bufferList),
                frameCount: frameCount,
                format: format,
                formatDescription: formatDescription,
                presentationTimeStamp: pts
            )
            shared.appendTimeline(
                renderStartFrame: nextRenderFrame,
                frameCount: Int64(frameCount),
                mediaStartFrame: block.mediaStartFrame,
                sampleRate: format.sampleRate,
                epoch: epoch
            )
            sink.enqueue(sampleBuffer)
            nextRenderFrame += Int64(frameCount)
        } catch {
            stopPlaybackAndFlush(clearSource: true)
            let osError: Error
            if case PCMSampleBufferBuilder.BuildError.coreMediaFailure(let status) = error {
                osError = NSError(domain: NSOSStatusErrorDomain, code: Int(status))
            } else {
                osError = error
            }
            onFailed?(generation, osError, Date())
        }
    }

    // MARK: - Automatic flush & renderer failure recovery

    private func handleAutomaticFlush(at flushTime: CMTime) {
        guard activeGeneration > 0, isSourceReady, source != nil, currentFormat != nil else { return }
        shared.recordAutoFlush()

        let recoveryMediaTime: Double
        if flushTime.isValid, flushTime.seconds.isFinite {
            recoveryMediaTime = shared.mediaTime(forRenderTime: flushTime.seconds)
        } else {
            recoveryMediaTime = shared.mediaTime(forRenderTime: sink.currentTime.seconds)
        }
        reanchorAndRefill(atMediaTime: recoveryMediaTime)
        onLog?("renderer flushed", Date(), ["at": .seconds(recoveryMediaTime)])
    }

    private func reanchorAndRefill(atMediaTime mediaTime: Double) {
        guard let source, activeGeneration > 0, isSourceReady, currentFormat != nil else { return }
        let generation = activeGeneration
        let epoch = shared.beginEpoch(anchorMediaTime: mediaTime)
        activeEpoch = epoch

        cancelRefillTimer()
        removeBoundaryObserver()
        stopRequestingMediaDataIfNeeded()
        sink.setRate(0, time: .invalid)
        sink.flush()
        isSynchronizerPlaying = false
        reachedSourceEOF = false
        isWaitingForSource = false
        hasEmittedEOF = false
        eofPendingOnPlay = false
        trimmer?.reset()
        voiceBoost.reset()

        switch source.seek(to: mediaTime) {
        case .ready(let actualSeconds):
            nextRenderFrame = 0
            let zero = CMTime(value: 0, timescale: renderTimescale)
            sink.setRate(0, time: zero)
            shared.updateAnchor(actualSeconds, ifEpoch: epoch)
            startRequestingMediaDataIfNeeded(generation: generation, epoch: epoch)
            pumpBuffers(generation: generation, epoch: epoch)
            if isPlayingWanted {
                if eofPendingOnPlay {
                    eofPendingOnPlay = false
                    emitEOF(generation: generation, epoch: epoch, finalRenderEnd: CMTime(value: nextRenderFrame, timescale: renderTimescale))
                } else if !isSynchronizerPlaying && nextRenderFrame > 0 && (!isWaitingForSource || enqueuedAheadSeconds() > 0.05) {
                    isSynchronizerPlaying = true
                    sink.setRate(baseSpeed, time: zero)
                    armRefillTimerIfNeeded(generation: generation, epoch: epoch)
                    onStatusChanged?(generation, .playing, false, false, Date())
                } else if isWaitingForSource && !isSynchronizerPlaying {
                    onStatusChanged?(generation, .waiting, true, false, Date())
                }
            }
        case .pending(let targetSeconds):
            nextRenderFrame = 0
            let zero = CMTime(value: 0, timescale: renderTimescale)
            sink.setRate(0, time: zero)
            shared.updateAnchor(targetSeconds, ifEpoch: epoch)
            isWaitingForSource = true
            if isPlayingWanted {
                onStatusChanged?(generation, .waiting, true, false, Date())
            }
        case .fallback(let reason):
            stopPlaybackAndFlush(clearSource: true)
            onFallbackToStandard?(generation, reason, Date())
        case .failure(let error):
            stopPlaybackAndFlush(clearSource: true)
            onFailed?(generation, error, Date())
        }
    }

    private func handleRendererFailure(_ error: Error?) {
        guard activeGeneration > 0 else { return }
        let generation = activeGeneration
        let resolvedError = error ?? sink.error ?? NSError(domain: NSOSStatusErrorDomain, code: Int(kAudioUnitErr_FailedInitialization))
        stopPlaybackAndFlush(clearSource: true)
        onFailed?(generation, resolvedError, Date())
    }

    // MARK: - Observers & timers

    private func installPeriodicObserverIfNeeded() {
        guard periodicObserverToken == nil else { return }
        let interval = CMTime(seconds: periodicIntervalSeconds, preferredTimescale: 1000)
        periodicObserverToken = sink.addPeriodicTimeObserver(forInterval: interval, queue: queue) { [weak self] time in
            self?.handlePeriodicTick(at: time)
        }
    }

    private func removePeriodicObserver() {
        if let token = periodicObserverToken {
            sink.removeTimeObserver(token)
            periodicObserverToken = nil
        }
    }

    private func handlePeriodicTick(at renderTime: CMTime) {
        guard isSynchronizerPlaying, activeGeneration > 0, !hasEmittedEOF else { return }
        let renderSeconds = renderTime.seconds.isFinite ? max(renderTime.seconds, 0) : 0
        let mediaSeconds = shared.monotonicMediaTime(forRenderTime: renderSeconds)
        shared.setBufferedSeconds(source?.bufferedSeconds(from: mediaSeconds))
        shared.pruneTimeline(beforeRenderTime: renderSeconds, epoch: activeEpoch)
        onPeriodicPosition?(activeGeneration, mediaSeconds)
        if !reachedSourceEOF {
            if isWaitingForSource {
                checkUnderrunWhileWaiting(generation: activeGeneration)
            } else {
                pumpBuffers(generation: activeGeneration, epoch: activeEpoch)
            }
        }
    }

    private func checkUnderrunWhileWaiting(generation: Int) {
        guard isWaitingForSource, isSynchronizerPlaying, enqueuedAheadSeconds() <= 0.05 else { return }
        shared.recordUnderrun()
        isSynchronizerPlaying = false
        sink.setRate(0, time: .invalid)
        let now = Date()
        onStatusChanged?(generation, .waiting, true, false, now)
        onStalled?(generation, now)
    }

    private func scheduleEOFObserver(generation: Int, epoch: UInt64) {
        removeBoundaryObserver()
        let finalRenderEnd = CMTime(value: nextRenderFrame, timescale: renderTimescale)
        let current = sink.currentTime
        if nextRenderFrame <= 0 || (current.isValid && CMTimeCompare(current, finalRenderEnd) >= 0) {
            if isPlayingWanted {
                emitEOF(generation: generation, epoch: epoch, finalRenderEnd: finalRenderEnd)
            } else {
                eofPendingOnPlay = true
            }
            return
        }

        boundaryObserverToken = sink.addBoundaryTimeObserver(forTime: finalRenderEnd, queue: queue) { [weak self] in
            self?.emitEOF(generation: generation, epoch: epoch, finalRenderEnd: finalRenderEnd)
        }
    }

    private func emitEOF(generation: Int, epoch: UInt64, finalRenderEnd: CMTime) {
        guard generation == activeGeneration, epoch == activeEpoch, !hasEmittedEOF else { return }
        hasEmittedEOF = true
        isPlayingWanted = false
        isSynchronizerPlaying = false
        cancelRefillTimer()
        removeBoundaryObserver()
        sink.setRate(0, time: finalRenderEnd)
        releaseFinishedStreamSourceIfNeeded()
        onEnded?(generation, Date())
    }

    /// Closes and deletes the finished remote stream's temporary cache file immediately on EOF
    /// while preserving `loadedEngineSource` so subsequent replay or backward seek can reopen cleanly.
    private func releaseFinishedStreamSourceIfNeeded() {
        guard !isLocalFile, let finishedSource = source else { return }
        shared.setActiveSource(nil)
        finishedSource.onDataAvailable = nil
        finishedSource.onDurationUpdated = nil
        finishedSource.onNetworkError = nil
        finishedSource.close()
        source = nil
        shared.setBufferedSeconds(0)
    }

    private func reopenSourceAfterEOF(
        at targetSeconds: Double,
        generation: Int,
        epoch: UInt64,
        completion: (@Sendable (Bool) -> Void)?
    ) {
        guard let engineSource = loadedEngineSource else {
            completion?(false)
            return
        }
        activeEpoch = epoch
        cancelRefillTimer()
        removeBoundaryObserver()
        stopRequestingMediaDataIfNeeded()
        sink.setRate(0, time: .invalid)
        sink.flush()
        isSynchronizerPlaying = false
        reachedSourceEOF = false
        isWaitingForSource = false
        hasEmittedEOF = false
        eofPendingOnPlay = false
        nextRenderFrame = 0
        trimmer?.reset()
        voiceBoost.reset()

        let zero = CMTime(value: 0, timescale: renderTimescale)
        sink.setRate(0, time: zero)
        shared.updateAnchor(targetSeconds, ifEpoch: epoch)

        let newSource = sourceFactory(engineSource)
        self.source = newSource
        shared.setActiveSource(newSource)
        attachSourceCallbacks(to: newSource, generation: generation)
        pendingStartSeconds = targetSeconds
        suppressNextReadyCallback = true

        switch newSource.open(at: targetSeconds) {
        case .ready(let format, let duration, let actualStart):
            completeSourceReady(
                format: format,
                duration: duration,
                actualStartSeconds: actualStart,
                generation: generation,
                epoch: epoch
            )
            completion?(true)
        case .pending:
            isSourceReady = false
            isWaitingForSource = true
            if isPlayingWanted {
                onStatusChanged?(generation, .waiting, true, false, Date())
            }
            completion?(true)
        case .fallback(let reason):
            stopPlaybackAndFlush(clearSource: true)
            onFallbackToStandard?(generation, reason, Date())
            completion?(false)
        case .failure(let error):
            stopPlaybackAndFlush(clearSource: true)
            onFailed?(generation, error, Date())
            completion?(false)
        }
    }

    private func removeBoundaryObserver() {
        if let token = boundaryObserverToken {
            sink.removeTimeObserver(token)
            boundaryObserverToken = nil
        }
    }

    private func startRequestingMediaDataIfNeeded(generation: Int, epoch: UInt64) {
        guard !isRequestingMediaData else { return }
        isRequestingMediaData = true
        sink.requestMediaDataWhenReady(on: queue) { [weak self] in
            self?.pumpBuffers(generation: generation, epoch: epoch)
        }
    }

    private func stopRequestingMediaDataIfNeeded() {
        guard isRequestingMediaData else { return }
        isRequestingMediaData = false
        sink.stopRequestingMediaData()
    }

    private func armRefillTimerIfNeeded(generation: Int, epoch: UInt64) {
        guard refillTimer == nil, !reachedSourceEOF else { return }
        let timer = DispatchSource.makeTimerSource(queue: queue)
        timer.schedule(
            deadline: .now() + .milliseconds(Self.refillTimerIntervalMs),
            repeating: .milliseconds(Self.refillTimerIntervalMs)
        )
        timer.setEventHandler { [weak self] in
            guard let self, self.activeGeneration == generation, self.activeEpoch == epoch, self.isSynchronizerPlaying else {
                return
            }
            if !self.reachedSourceEOF {
                if self.isWaitingForSource {
                    self.checkUnderrunWhileWaiting(generation: generation)
                } else {
                    self.pumpBuffers(generation: generation, epoch: epoch)
                }
            }
        }
        timer.resume()
        refillTimer = timer
    }

    private func cancelRefillTimer() {
        refillTimer?.cancel()
        refillTimer = nil
    }

    private func stopPlaybackAndFlush(clearSource: Bool) {
        cancelRefillTimer()
        removeBoundaryObserver()
        stopRequestingMediaDataIfNeeded()
        sink.setRate(0, time: .invalid)
        sink.flush()
        isPlayingWanted = false
        isSynchronizerPlaying = false
        isSourceReady = false
        reachedSourceEOF = false
        isWaitingForSource = false
        hasEmittedEOF = false
        eofPendingOnPlay = false
        nextRenderFrame = 0
        trimmer?.reset()
        voiceBoost.reset()
        if clearSource {
            shared.setActiveSource(nil)
            source?.onDataAvailable = nil
            source?.onDurationUpdated = nil
            source?.onNetworkError = nil
            source?.close()
            source = nil
            loadedEngineSource = nil
            isLocalFile = false
            suppressNextReadyCallback = false
            shared.setBufferedSeconds(nil)
        }
    }

    private func enqueuedAheadSeconds() -> Double {
        guard let format = currentFormat, format.sampleRate > 0 else { return 0 }
        let current = sink.currentTime.seconds
        let currentSeconds = current.isFinite ? max(current, 0) : 0
        let enqueuedSeconds = Double(nextRenderFrame) / format.sampleRate
        return max(enqueuedSeconds - currentSeconds, 0)
    }
}
