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
    var supportsPrefetch: Bool { false }
    var callbacks = PlaybackEngineCallbacks()

    private let decodeQueue = DispatchQueue(label: "com.tincan.audio.sample-buffer.decode", qos: .userInitiated)
    private let sink: any SampleBufferSink
    private let shared = SampleBufferState()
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

    private let chapters = EpisodeChapterAsset()
    var chapterAsset: AVAsset? { chapters.asset(for: currentSource) }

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
        decodeQueue.async { [worker] in
            worker.tearDown()
        }
    }

    /// Default source factory: local downloaded files use `LocalFilePCMSource`; remote `https` streams
    /// use `StreamingPCMSource` backed by `ProgressiveHTTPByteSource`.
    nonisolated static let defaultSourceFactory: PCMAudioSourceFactory = { source in
        if let stream = source.prepared {
            return StreamingPCMSource(url: stream.cacheURL, transport: stream, manifest: stream.manifest, mp3Index: stream.mp3Index)
        }
        if source.isCopy || source.url.isFileURL { return LocalFilePCMSource(url: source.url, manifest: source.manifest) }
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
        let epoch = replaceSource(source, generation: generation, position: start)
        decodeQueue.async { [worker, baseSpeed, effects] in
            worker.load(source: source, at: start, generation: generation, epoch: epoch, baseSpeed: baseSpeed, effects: effects)
        }
    }

    private func replaceSource(_ source: PlaybackEngineSource?, generation: Int, position: Double) -> UInt64 {
        shared.cancelActiveSourceIO()
        chapters.clear()
        currentSource = source
        currentGeneration = generation
        hasLoadedMedia = source != nil
        isReady = false
        hasFailedLoad = false
        transportStatus = .paused
        isOutOfAudio = false
        isRateNonZero = false
        duration = nil
        return shared.beginEpoch(anchorMediaTime: position)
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
        decodeQueue.async { [worker] in
            worker.play(atRate: speed, generation: generation)
        }
    }

    func pause() {
        transportStatus = .paused
        isOutOfAudio = false
        isRateNonZero = false
        decodeQueue.async { [worker] in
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
        decodeQueue.async { [worker] in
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
        decodeQueue.async { [worker] in
            worker.setBaseSpeed(baseSpeed)
        }
    }

    func setAudioEffects(_ effects: PlaybackEngineEffects) {
        let voiceBoostChanged = effects.voiceBoost != self.effects.voiceBoost
        self.effects = effects
        decodeQueue.async { [worker] in
            worker.setAudioEffects(effects, voiceBoostChanged: voiceBoostChanged)
        }
    }

    func prepareForReplacement() {
        pause()
    }

    func unload() {
        let epoch = replaceSource(nil, generation: currentGeneration + 1, position: 0)
        decodeQueue.async { [worker] in worker.unload(epoch: epoch) }
    }

    func resetAfterMediaServicesReset() {
        let epoch = replaceSource(nil, generation: currentGeneration + 1, position: 0)
        decodeQueue.async { [worker] in worker.resetAfterMediaServicesReset(epoch: epoch) }
    }

    func takeStretchSummary(at date: Date) -> PlaybackEngineStretchSummary? {
        shared.takeStretchSummary(through: sink.currentTime.seconds)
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
        worker.onAdSkipped = { [weak self] generation, epoch, interval in
            DispatchQueue.main.async {
                guard let self, generation == self.currentGeneration, self.hasLoadedMedia,
                      self.shared.isCurrentPass(epoch) else { return }
                self.callbacks.onAdSkipped?(generation, interval)
            }
        }
        worker.onEnded = { [weak self] generation, cutEpoch, at in
            DispatchQueue.main.async {
                guard let self else { return }
                if let cutEpoch, generation == self.currentGeneration, !self.shared.isCurrent(cutEpoch) { return }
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

// MARK: - Background serial decode, trim, Voice Boost, and enqueue worker

private final class DecodeWorker: @unchecked Sendable {
    private static let maxPullIterationsPerPump = 128

    private let queue: DispatchQueue
    private let sink: any SampleBufferSink
    private let sourceFactory: PCMAudioSourceFactory
    private let shared: SampleBufferState
    private let targetBufferDepthSeconds: Double
    private let periodicIntervalSeconds: Double

    private var source: (any PCMAudioSource)?
    private var loadedEngineSource: PlaybackEngineSource?
    private var isLocalFile: Bool = false
    private var suppressNextReadyCallback: Bool = false
    private var skipAds = false
    private var effects = PlaybackEngineEffects(smartSpeed: true)
    private var adReader: AdBreakReader?
    private var streamFrames: BufferedStreamFrames?
    private var pendingSkips: [(time: CMTime, interval: PreparedManifest.Interval, token: Any?)] = []
    private var rebuildCutsOnPlay = false
    private var pausedForResume = false
    private var preparedMP3: StreamingPCMSource? {
        guard skipAds, loadedEngineSource?.prepared?.manifest.format == "MP3",
              let stream = source as? StreamingPCMSource, stream.isReady, stream.exactPosition else { return nil }
        return stream
    }
    private var trimmer: LookaheadSilenceTrimmer?
    private var voiceBoost: SampleBufferVoiceBoost?
    private var currentFormat: PCMFormat?
    private var formatDescription: CMAudioFormatDescription?
    private var renderTimescale: CMTimeScale = 48_000

    private var activeGeneration: Int = 0
    private var activeEpoch: UInt64 = 0
    private var baseSpeed: Float = 1.0

    private var isSourceReady: Bool = false
    private var isPlayingWanted: Bool = false {
        didSet { adReader?.playbackWanted = isPlayingWanted }
    }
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
    private var refillAt: Double = 0

    // Worker-to-engine callbacks (invoked from `queue`, hopped to `@MainActor` by `SampleBufferPlaybackEngine`).
    var onReady: ((Int, PlaybackEngineReadyInfo, Date) -> Void)?
    var onDurationChanged: ((Int, Double) -> Void)?
    var onStatusChanged: ((Int, PlaybackEngineTransportStatus, Bool, Bool, Date) -> Void)?
    var onPeriodicPosition: ((Int, Double) -> Void)?
    var onAdSkipped: ((Int, UInt64, PreparedManifest.Interval) -> Void)?
    var onEnded: ((Int, UInt64?, Date) -> Void)?
    var onFailed: ((Int, Error?, Date) -> Void)?
    var onStalled: ((Int, Date) -> Void)?
    var onNetworkError: ((Int, Failure, Date) -> Void)?
    var onFallbackToStandard: ((Int, PlaybackEngineFallbackReason, Date) -> Void)?
    var onLog: ((StaticString, Date, LogDetails) -> Void)?

    init(
        queue: DispatchQueue,
        sink: any SampleBufferSink,
        sourceFactory: @escaping PCMAudioSourceFactory,
        shared: SampleBufferState,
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
            self?.queue.async { [weak self] in
                self?.handleAutomaticFlush(at: flushTime)
            }
        }
        sink.onFailure = { [weak self] error in
            self?.queue.async { [weak self] in
                self?.handleRendererFailure(error)
            }
        }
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
        stopPlaybackAndFlush()

        activeGeneration = generation
        activeEpoch = epoch
        self.baseSpeed = baseSpeed
        self.effects = effects
        skipAds = effects.skipsAds(in: engineSource)
        loadedEngineSource = engineSource
        isLocalFile = engineSource.isCopy || engineSource.url.isFileURL
        openSource(engineSource, at: position, generation: generation, epoch: epoch, replay: false)
    }

    /// A finished remote stream is reopened on replay, without a second ready event.
    @discardableResult
    private func openSource(
        _ engineSource: PlaybackEngineSource, at start: Double, generation: Int, epoch: UInt64, replay: Bool
    ) -> Bool {
        shared.setWantsDataAvailable(true)
        let newSource = sourceFactory(engineSource)
        source = newSource
        shared.setActiveSource(newSource)
        attachSourceCallbacks(to: newSource, generation: generation)
        pendingStartSeconds = start
        suppressNextReadyCallback = replay
        let result = newSource.open(at: start)
        if case .pending = result {
            isSourceReady = false
            isWaitingForSource = true
            if replay && isPlayingWanted { onStatusChanged?(generation, .waiting, true, false, Date()) }
        }
        return handleOpen(result, generation: generation, epoch: epoch)
    }

    @discardableResult
    private func handleOpen(_ result: PCMSourceOpenResult, generation: Int, epoch: UInt64) -> Bool {
        switch result {
        case .ready(let format, let duration, let start):
            completeSourceReady(format: format, duration: duration, actualStartSeconds: start, generation: generation, epoch: epoch)
            return true
        case .pending:
            return true
        case .fallback(let reason):
            stopPlaybackAndFlush()
            onFallbackToStandard?(generation, reason, Date())
        case .failure(let error):
            stopPlaybackAndFlush()
            onFailed?(generation, error, Date())
        }
        return false
    }

    func play(atRate speed: Float, generation: Int) {
        guard generation == activeGeneration else { return }
        let rateChanged = updateSpeed(speed)
        let starting = !isPlayingWanted
        let recovering = pausedForResume && preparedMP3?.byteSource.clearPreparedNetworkError() == true
        pausedForResume = false
        if recovering && adReader?.hasReadFailure == true { rebuildCutsOnPlay = true }
        isPlayingWanted = true
        shared.recordPlayed()
        if rebuildCutsOnPlay || (rateChanged && skipAds && isSourceReady && !hasEmittedEOF) {
            rebuildOutput()
            return
        }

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

        if starting, let stream = preparedMP3 { stream.byteSource.prefetchPreparedGap(from: stream.parseByteOffset) }
        if !reachedSourceEOF {
            pumpBuffers(generation: generation, epoch: activeEpoch)
        }

        if !canStartPlayback {
            cancelRefillTimer()
            isSynchronizerPlaying = false
            sink.setRate(0, time: .invalid)
            onStatusChanged?(generation, .waiting, true, false, Date())
            return
        }

        guard !isSynchronizerPlaying, !hasEmittedEOF else { return }
        if nextRenderFrame > 0 || reachedSourceEOF {
            startRenderer(generation, epoch: activeEpoch, time: .invalid)
        }
    }

    private func startRenderer(_ generation: Int, epoch: UInt64, time: CMTime) {
        isSynchronizerPlaying = true
        sink.setRate(baseSpeed, time: time)
        scheduleRefill()
        onStatusChanged?(generation, .playing, false, false, Date())
        reportSkips(through: sink.currentTime)
    }

    private var canStartPlayback: Bool {
        adReader?.primingOpening != true && (!isWaitingForSource || enqueuedAheadSeconds() > 0.05)
    }

    func pause() {
        if isSynchronizerPlaying { reportSkips(through: sink.currentTime) }
        let wasActive = isPlayingWanted || isSynchronizerPlaying
        if wasActive { pausedForResume = true }
        if wasActive && !hasEmittedEOF, let adReader {
            let position = shared.mediaTime(forRenderTime: sink.currentTime.seconds)
            rebuildCutsOnPlay = !pendingSkips.isEmpty || adReader.isPreparing
                || adReader.primingOpening || adReader.canRetry(at: position)
        }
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
        guard let source else {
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
        completion(reposition(source, to: targetSeconds, generation: generation, epoch: epoch, userSeek: true))
    }

    /// User seeks and renderer recovery both reset output time to zero and anchor
    /// the new timeline to the position the source actually reached.
    @discardableResult
    private func reposition(
        _ source: any PCMAudioSource, to target: Double, generation: Int, epoch: UInt64, userSeek: Bool
    ) -> Bool {
        activeEpoch = epoch
        flushOutput()
        shared.setWantsDataAvailable(true)
        if userSeek, loadedEngineSource?.prepared != nil {
            (source as? StreamingPCMSource)?.byteSource.clearPreparedNetworkError()
        }
        let result: PCMSourceSeekResult
        if !userSeek || source.canPrepareAdBreak, let format = currentFormat,
           let frame = Int64(exactly: (target * format.sampleRate).rounded()),
           streamFrames?.rewind(to: frame) == true {
            result = .ready(actualSeconds: Double(frame) / format.sampleRate)
        } else {
            streamFrames = nil
            result = source.seek(to: target)
        }
        switch result {
        case .ready(let actual):
            if isPlayingWanted, let stream = preparedMP3 { stream.byteSource.prefetchPreparedGap(from: stream.parseByteOffset) }
            resetClock(at: actual, epoch: epoch)
            if userSeek { shared.setBufferedSeconds(source.bufferedSeconds(from: actual)) }
            pumpBuffers(generation: generation, epoch: epoch)
            resumeAfterRefill(generation: generation, epoch: epoch)
            return true
        case .pending(let pending):
            resetClock(at: pending, epoch: epoch)
            isWaitingForSource = true
            if isPlayingWanted { onStatusChanged?(generation, .waiting, true, false, Date()) }
            return true
        case .fallback(let reason):
            stopPlaybackAndFlush()
            onFallbackToStandard?(generation, reason, Date())
        case .failure(let error):
            stopPlaybackAndFlush()
            onFailed?(generation, error, Date())
        }
        return false
    }

    private func resetClock(at seconds: Double, epoch: UInt64) {
        nextRenderFrame = 0
        sink.setRate(0, time: CMTime(value: 0, timescale: renderTimescale))
        shared.updateAnchor(seconds, ifEpoch: epoch)
        if streamFrames == nil, let prepared = loadedEngineSource?.prepared, !prepared.manifest.intervals.isEmpty {
            streamFrames = BufferedStreamFrames()
        }
        adReader = AdBreakReader.prepare(engine: loadedEngineSource, source: source, at: seconds, format: currentFormat,
            effects: effects, speed: baseSpeed, playing: isPlayingWanted, queue: queue, retention: streamFrames?.retention, log: onLog
        ) { [weak self, generation = activeGeneration] start in
            guard let self, self.activeGeneration == generation, self.activeEpoch == epoch,
                  self.adReader?.expireWait(for: start, playableSeconds: self.queuedPlaybackSeconds) == true else { return }
            self.handleSourceDataAvailable(generation: generation)
        }
    }

    private func updateSpeed(_ speed: Float) -> Bool {
        guard speed.isFinite, speed > 0, speed != baseSpeed else { return false }
        baseSpeed = speed
        trimmer?.setBaseSpeed(speed)
        return true
    }

    func setBaseSpeed(_ speed: Float) {
        guard updateSpeed(speed) else { return }
        if skipAds && isSourceReady && !hasEmittedEOF {
            rebuildOutput()
        } else if isSynchronizerPlaying {
            sink.setRate(speed, time: .invalid)
            // A faster clock can empty the old buffer before its scheduled refill.
            if isWaitingForSource { scheduleRefill() }
            else if !reachedSourceEOF { pumpBuffers(generation: activeGeneration, epoch: activeEpoch) }
        }
    }

    func setAudioEffects(_ effects: PlaybackEngineEffects, voiceBoostChanged: Bool) {
        let smartChanged = self.effects.smartSpeed != effects.smartSpeed
        self.effects = effects
        guard let loadedEngineSource else { return }
        let previouslySkipping = skipAds
        skipAds = effects.skipsAds(in: loadedEngineSource)
        guard isSourceReady else { return }
        if voiceBoostChanged, let currentFormat { configureVoiceBoost(for: currentFormat) }
        guard !hasEmittedEOF else { return }
        if previouslySkipping != skipAds || smartChanged || (voiceBoostChanged && (isLocalFile || skipAds)) {
            rebuildOutput()
        }
    }

    private func rebuildOutput() {
        let time = sink.currentTime
        if isSynchronizerPlaying { reportSkips(through: time) }
        reanchorAndRefill(atMediaTime: shared.mediaTime(forRenderTime: time.seconds))
    }

    func unload(epoch: UInt64) {
        activeEpoch = epoch
        activeGeneration = 0
        stopPlaybackAndFlush()
    }

    func resetAfterMediaServicesReset(epoch: UInt64) {
        unload(epoch: epoch)
        removePeriodicObserver()
        sink.rebuild()
        currentFormat = nil
        formatDescription = nil
        trimmer = nil
        voiceBoost = nil
    }

    func tearDown() {
        stopPlaybackAndFlush()
        removePeriodicObserver()
        sink.onAutomaticFlush = nil
        sink.onFailure = nil
        voiceBoost = nil
    }

    // MARK: - Pipeline setup & pump loop

    private func attachSourceCallbacks(to audioSource: any PCMAudioSource, generation: Int) {
        audioSource.onDataAvailable = { [weak self] in
            guard let self, self.shared.shouldScheduleDataAvailable() else { return }
            self.queue.async { [weak self] in
                guard let self else { return }
                self.shared.clearDataAvailablePending()
                guard self.activeGeneration == generation else { return }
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
            let result = source.pollOpen(requestedStartSeconds: pendingStartSeconds)
            handleOpen(result, generation: generation, epoch: activeEpoch)
            return
        }

        let wasWaiting = isWaitingForSource
        isWaitingForSource = false
        if !reachedSourceEOF {
            pumpBuffers(generation: generation, epoch: activeEpoch)
        }
        if wasWaiting, isPlayingWanted, !isSynchronizerPlaying, !hasEmittedEOF {
            if eofPendingOnPlay {
                eofPendingOnPlay = false
                emitEOF(generation: generation, epoch: activeEpoch, finalRenderEnd: CMTime(value: nextRenderFrame, timescale: renderTimescale))
            } else if nextRenderFrame > 0 && canStartPlayback {
                startRenderer(generation, epoch: activeEpoch, time: .invalid)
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
        resetClock(at: actualStartSeconds, epoch: epoch)
        shared.setBufferedSeconds(source?.bufferedSeconds(from: actualStartSeconds))

        installPeriodicObserverIfNeeded()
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

        if !hasEmittedEOF { resumeAfterRefill(generation: generation, epoch: epoch) }
    }

    /// Play can arrive before the source is ready. A paused seek must stay paused.
    private func resumeAfterRefill(generation: Int, epoch: UInt64) {
        guard isPlayingWanted else { return }
        if eofPendingOnPlay {
            eofPendingOnPlay = false
            emitEOF(generation: generation, epoch: epoch, finalRenderEnd: CMTime(value: nextRenderFrame, timescale: renderTimescale))
        } else if !isSynchronizerPlaying && nextRenderFrame > 0 && canStartPlayback {
            startRenderer(generation, epoch: epoch, time: CMTime(value: 0, timescale: renderTimescale))
        } else if !canStartPlayback && !isSynchronizerPlaying {
            onStatusChanged?(generation, .waiting, true, false, Date())
        }
    }

    private func configurePipeline(for format: PCMFormat) {
        if currentFormat != format {
            sink.prepare(for: format)
            currentFormat = format
            renderTimescale = CMTimeScale(max(1, Int32(format.sampleRate.rounded())))
            formatDescription = try? PCMSampleBufferBuilder.makeFormatDescription(for: format)
            trimmer = LookaheadSilenceTrimmer(format: format, baseSpeed: baseSpeed)
            voiceBoost = nil
        } else {
            trimmer?.setBaseSpeed(baseSpeed)
            trimmer?.reset()
            voiceBoost?.reset()
        }
        configureVoiceBoost(for: format)
    }

    private func configureVoiceBoost(for format: PCMFormat) {
        guard effects.voiceBoost else { voiceBoost = nil; return }
        guard voiceBoost == nil else { return }
        do {
            voiceBoost = try SampleBufferVoiceBoost(format: format, maxFrames: SampleBufferPlaybackEngine.readChunkFrames)
        } catch {
            let from: LogValue = isLocalFile ? "stored" : "stream"
            onLog?("audio effects not prepared", Date(),
                   SampleBufferPlaybackEngine.voiceBoostPrepareFailureLogDetails(for: error, from: from))
        }
    }

    private var refill: SampleBufferRefill {
        SampleBufferRefill(depth: targetBufferDepthSeconds, speed: baseSpeed, checksBreaks: adReader != nil)
    }

    private func pumpBuffers(generation: Int, epoch: UInt64) {
        guard generation == activeGeneration, epoch == activeEpoch, !reachedSourceEOF,
              let source, let format = currentFormat, let trimmer else { return }

        shared.setWantsDataAvailable(true)
        // The render clock runs at the listener's speed, so this is the same listening time at any of them.
        var depth = refill.target
        if streamFrames != nil || adReader != nil {
            if isSynchronizerPlaying { reportSkips(through: sink.currentTime) }
            let now = shared.mediaTime(forRenderTime: sink.currentTime.seconds)
            streamFrames?.discard(before: Int64((now * format.sampleRate).rounded()))
            if isSynchronizerPlaying, let adReader {
                depth = max(depth, adReader.preparationDepth(at: now, speed: baseSpeed))
            }
        }
        func pull() -> PCMSourceReadResult {
            let size = SampleBufferPlaybackEngine.readChunkFrames
            return streamFrames?.read(from: source, maxFrames: size) ?? source.read(maxFrames: size)
        }
        var iterations = 0
        while sink.isReadyForMoreMediaData,
              enqueuedAheadSeconds() < depth,
              !reachedSourceEOF,
              iterations < Self.maxPullIterationsPerPump {
            iterations += 1
            let result: PCMSourceReadResult
            if let adReader {
                let playable = queuedPlaybackSeconds
                let step = adReader.read(canPrepare: !isSynchronizerPlaying || playable > 0.25,
                                         playableSeconds: playable, pull: pull)
                if let interval = step.skipped {
                    // A source jump resets analysis. Emit the last partial speech window
                    // first, so neither the cut clock nor silence savings include the ad.
                    if effects.smartSpeed {
                        for block in trimmer.flush() {
                            enqueueBlock(block, format: format, generation: generation, epoch: epoch)
                        }
                    }
                    scheduleSkip(interval, generation: generation, epoch: epoch)
                }
                guard let output = step.output else { continue }
                result = output
            } else {
                result = pull()
            }
            switch result {
            case .frames(let chunk):
                isWaitingForSource = false
                let blocks = effects.smartSpeed ? trimmer.process(chunk) : [TrimmedPCMBlock.passthrough(chunk)]
                for block in blocks {
                    guard generation == activeGeneration, epoch == activeEpoch else { return }
                    enqueueBlock(block, format: format, generation: generation, epoch: epoch)
                }

            case .eof:
                reachedSourceEOF = true
                adReader?.finishOpening()
                isWaitingForSource = false
                shared.setWantsDataAvailable(false)
                let tailBlocks = effects.smartSpeed ? trimmer.flush() : []
                for block in tailBlocks {
                    guard generation == activeGeneration, epoch == activeEpoch else { return }
                    enqueueBlock(block, format: format, generation: generation, epoch: epoch)
                }
                stopRequestingMediaDataIfNeeded()
                cancelRefillTimer()
                scheduleEOFObserver(generation: generation, epoch: epoch)
                // A long opening cut can finish decoding in a later pump, after play() returned.
                if skipAds && !hasEmittedEOF { resumeAfterRefill(generation: generation, epoch: epoch) }
                return

            case .waiting:
                isWaitingForSource = true
                checkUnderrunWhileWaiting(generation: generation)

            case .fallback(let reason):
                stopPlaybackAndFlush()
                onFallbackToStandard?(generation, reason, Date())
                return

            case .failure(let error):
                stopPlaybackAndFlush()
                onFailed?(generation, error, Date())
                return
            }

            if isWaitingForSource {
                break
            }
        }

        let clock = sink.currentTime.seconds
        let currentRenderSeconds = clock.isFinite ? max(clock, 0) : 0
        let currentMediaSeconds = shared.mediaTime(forRenderTime: currentRenderSeconds)
        shared.setBufferedSeconds(source.bufferedSeconds(from: currentMediaSeconds))
        shared.pruneTimeline(beforeRenderTime: currentRenderSeconds, epoch: epoch)

        let ahead = max(Double(nextRenderFrame) / format.sampleRate - currentRenderSeconds, 0)
        let isFull = ahead >= depth
        let yields = iterations >= Self.maxPullIterationsPerPump && sink.isReadyForMoreMediaData && !isFull
        // The renderer calls again at once for as long as it has room, which kept a core busy. So it is only asked
        // while it is what holds this up. Otherwise the timer, new data or play() fills it next.
        if isFull || isWaitingForSource || yields || (isSynchronizerPlaying && !refill.needsRoom(at: ahead)) {
            stopRequestingMediaDataIfNeeded()
        } else if !isRequestingMediaData {
            isRequestingMediaData = true
            sink.requestMediaDataWhenReady(on: queue) { [weak self] in
                self?.pumpBuffers(generation: generation, epoch: epoch)
            }
        }

        if !reachedSourceEOF && !isWaitingForSource {
            if yields {
                // Yield to allow pause/seek commands to interleave cleanly across very long silences.
                queue.async { [weak self] in
                    self?.pumpBuffers(generation: generation, epoch: epoch)
                }
            } else {
                // Buffer is full or renderer isn't requesting more right now; suppress redundant network wakeups.
                if nextRenderFrame > 0 { adReader?.finishOpening() }
                shared.setWantsDataAvailable(false)
            }
        }

        if isSynchronizerPlaying {
            scheduleRefill()
        } else if isPlayingWanted && !hasEmittedEOF && nextRenderFrame > 0 && canStartPlayback {
            startRenderer(generation, epoch: epoch, time: .invalid)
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
            cuts: block.cutCount, epoch: epoch,
            at: skipAds ? Double(nextRenderFrame) / format.sampleRate : nil
        )
        let frameCount = block.frameCount
        guard frameCount > 0 else { return }

        let pts = CMTime(value: nextRenderFrame, timescale: renderTimescale)
        do {
            let sampleBuffer: CMSampleBuffer
            if let voiceBoost {
                sampleBuffer = try PCMSampleBufferBuilder.makeSampleBuffer(
                    bufferList: try voiceBoost.process(block),
                    frameCount: frameCount,
                    format: format,
                    formatDescription: formatDescription,
                    presentationTimeStamp: pts
                )
            } else {
                sampleBuffer = try PCMSampleBufferBuilder.makeSampleBuffer(
                    channels: block.channels,
                    format: format,
                    formatDescription: formatDescription,
                    presentationTimeStamp: pts
                )
            }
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
            stopPlaybackAndFlush()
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
        guard let epoch = shared.reanchor(mediaTime, through: sink.currentTime.seconds, ifCurrent: activeEpoch) else { return }
        reposition(source, to: mediaTime, generation: activeGeneration, epoch: epoch, userSeek: false)
    }

    private func handleRendererFailure(_ error: Error?) {
        guard activeGeneration > 0 else { return }
        let generation = activeGeneration
        let resolvedError = error ?? sink.error ?? NSError(domain: NSOSStatusErrorDomain, code: Int(kAudioUnitErr_FailedInitialization))
        stopPlaybackAndFlush()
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

    private func handlePeriodicTick(at tick: CMTime) {
        guard isSynchronizerPlaying, activeGeneration > 0, !hasEmittedEOF else { return }
        // A tick queued before a seek may still carry the old render clock.
        let renderTime = skipAds ? sink.currentTime : tick
        let renderSeconds = renderTime.seconds.isFinite ? max(renderTime.seconds, 0) : 0
        reportSkips(through: renderTime)
        let mediaSeconds = shared.monotonicMediaTime(forRenderTime: renderSeconds)
        onPeriodicPosition?(activeGeneration, mediaSeconds)
        if !reachedSourceEOF, !isWaitingForSource,
           refill.due(at: renderSeconds, nextTickIn: periodicIntervalSeconds, deadline: refillAt) {
            pumpBuffers(generation: activeGeneration, epoch: activeEpoch)
        } else {
            shared.setBufferedSeconds(source?.bufferedSeconds(from: mediaSeconds))
            shared.pruneTimeline(beforeRenderTime: renderSeconds, epoch: activeEpoch)
            checkUnderrunWhileWaiting(generation: activeGeneration)
        }
    }

    private func checkUnderrunWhileWaiting(generation: Int) {
        guard isWaitingForSource, isSynchronizerPlaying, enqueuedAheadSeconds() <= 0.05 else { return }
        cancelRefillTimer()
        shared.recordUnderrun()
        isSynchronizerPlaying = false
        sink.setRate(0, time: .invalid)
        let now = Date()
        onStatusChanged?(generation, .waiting, true, false, now)
        onStalled?(generation, now)
    }

    private func scheduleSkip(_ interval: PreparedManifest.Interval, generation: Int, epoch: UInt64) {
        let time = CMTime(value: nextRenderFrame, timescale: renderTimescale)
        var token: Any?
        if nextRenderFrame == 0 {
            shared.preparingOpening(epoch: epoch)
        } else if interval.end != loadedEngineSource?.manifest?.durationSeconds {
            token = sink.addBoundaryTimeObserver(forTime: time, queue: queue) { [weak self] in
                guard let self, self.activeGeneration == generation, self.activeEpoch == epoch,
                      self.isSynchronizerPlaying else { return }
                self.reportSkips(through: time)
            }
        }
        pendingSkips.append((time, interval, token))
    }

    /// Decode can be well ahead of playback. Only the running renderer (or its actual
    /// EOF boundary) can publish a skip. Paused preroll must never advance a checkpoint.
    private func reportSkips(through time: CMTime) {
        guard isPlayingWanted, time.isValid else { return }
        while let first = pendingSkips.first, CMTimeCompare(first.time, time) <= 0 {
            pendingSkips.removeFirst()
            if let token = first.token { sink.removeTimeObserver(token) }
            streamFrames?.preserveUndo(for: first.interval)
            shared.skipped(to: first.interval.end, epoch: activeEpoch)
            onAdSkipped?(activeGeneration, activeEpoch, first.interval)
        }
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
        if !pendingSkips.isEmpty && !isPlayingWanted {
            eofPendingOnPlay = true
            return
        }
        reportSkips(through: finalRenderEnd)
        hasEmittedEOF = true
        isPlayingWanted = false
        isSynchronizerPlaying = false
        cancelRefillTimer()
        removeBoundaryObserver()
        sink.setRate(0, time: finalRenderEnd)
        releaseFinishedStreamSourceIfNeeded()
        onEnded?(generation, skipAds ? epoch : nil, Date())
    }

    /// Closes and deletes the finished remote stream's temporary cache file immediately on EOF
    /// while preserving `loadedEngineSource` so subsequent replay or backward seek can reopen cleanly.
    private func releaseFinishedStreamSourceIfNeeded() {
        guard !isLocalFile, source != nil else { return }
        closeSource()
        shared.setBufferedSeconds(0)
    }

    private func closeSource() {
        pausedForResume = false
        streamFrames = nil
        shared.setActiveSource(nil)
        source?.onDataAvailable = nil
        source?.onDurationUpdated = nil
        source?.onNetworkError = nil
        source?.close()
        source = nil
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
        flushOutput()
        resetClock(at: targetSeconds, epoch: epoch)
        let opened = openSource(engineSource, at: targetSeconds, generation: generation, epoch: epoch, replay: true)
        completion?(opened)
    }

    private func removeBoundaryObserver() {
        if let token = boundaryObserverToken {
            sink.removeTimeObserver(token)
            boundaryObserverToken = nil
        }
    }

    private func stopRequestingMediaDataIfNeeded() {
        guard isRequestingMediaData else { return }
        isRequestingMediaData = false
        sink.stopRequestingMediaData()
    }

    /// A single deadline backs up the position observer even when its ticks stop.
    /// Every refill, rate change or network delivery replaces the old deadline.
    private func scheduleRefill() {
        guard isSynchronizerPlaying, !reachedSourceEOF else { return }
        let timer = refillTimer ?? DispatchSource.makeTimerSource(queue: queue)
        let clock = sink.currentTime.seconds
        let seconds = clock.isFinite ? max(clock, 0) : 0
        let ahead = max(Double(nextRenderFrame) / Double(renderTimescale) - seconds, 0)
        let delay = refill.delay(ahead: ahead, waiting: isWaitingForSource)
        // Share an existing position wakeup if the next tick would arrive too late.
        refillAt = seconds + delay * Double(baseSpeed)
        let leeway = isWaitingForSource || adReader != nil ? 0 : Int(min(40, delay * 100))
        timer.schedule(deadline: .now() + delay, leeway: .milliseconds(leeway))
        guard refillTimer == nil else { return }
        timer.setEventHandler { [weak self, generation = activeGeneration, epoch = activeEpoch] in
            guard let self, self.activeGeneration == generation, self.activeEpoch == epoch,
                  self.isSynchronizerPlaying, !self.reachedSourceEOF else { return }
            if self.isWaitingForSource {
                self.checkUnderrunWhileWaiting(generation: generation)
                self.scheduleRefill()
            } else {
                self.pumpBuffers(generation: generation, epoch: epoch)
            }
        }
        refillTimer = timer
        timer.resume()
    }

    private func cancelRefillTimer() {
        refillTimer?.cancel()
        refillTimer = nil
    }

    /// Keep the source and playback intent for seeks and automatic flush recovery.
    private func flushOutput() {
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
        adReader = nil
        for cut in pendingSkips { if let token = cut.token { sink.removeTimeObserver(token) } }
        pendingSkips.removeAll()
        rebuildCutsOnPlay = false
        trimmer?.reset()
        voiceBoost?.reset()
    }

    private func stopPlaybackAndFlush() {
        flushOutput()
        isPlayingWanted = false
        isSourceReady = false
        nextRenderFrame = 0
        closeSource()
        loadedEngineSource = nil
        isLocalFile = false
        suppressNextReadyCallback = false
        shared.setBufferedSeconds(nil)
    }

    private var queuedPlaybackSeconds: Double { enqueuedAheadSeconds(requireClock: true) / Double(baseSpeed) }
    private func enqueuedAheadSeconds(requireClock: Bool = false) -> Double {
        guard let format = currentFormat, format.sampleRate > 0 else { return 0 }
        let current = sink.currentTime.seconds
        if requireClock && !current.isFinite { return .nan }
        let currentSeconds = current.isFinite ? max(current, 0) : 0
        let enqueuedSeconds = Double(nextRenderFrame) / format.sampleRate
        return max(enqueuedSeconds - currentSeconds, 0)
    }
}
