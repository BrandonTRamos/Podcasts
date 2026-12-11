import AVFoundation
import Foundation

/// Standard `PlaybackEngine` implementation wrapping Apple's `AVQueuePlayer`, `AVPlayerItem` prefetching,
/// and `MTAudioProcessingTap` attachment for standalone Voice Boost (and legacy Smart Speed tap/rate handling
/// until retired).
///
/// Compiled in the iOS `App` target. Owns all `AVQueuePlayer` / `AVPlayerItem` KVO and notification observers
/// so `QueuePlayer` stays completely decoupled from Apple's player classes.
@MainActor
final class AVQueuePlaybackEngine: PlaybackEngine {
    private struct Prefetched {
        let token: Int
        let source: PlaybackEngineSource
        let file: AVPlayerItem
        let observations: [NSKeyValueObservation]
    }

    /// How often to report periodic playback position while playing, in seconds of the episode.
    private static let positionSeconds = 0.5
    /// A rate change the player reports this soon after one of Smart Speed's own, in seconds, is taken to be that one.
    private static let smartSpeedRateWindow: TimeInterval = 0.5
    /// How many retired item generations to retain so a late `didPlayToEndTimeNotification` maps to its generation.
    private static let maxRetiredItems = 8

    let kind: PlaybackEngineKind = .standard
    var callbacks = PlaybackEngineCallbacks()

    /// Made again if iOS restarts media services.
    private var player = AVQueuePlayer()
    private let observers = Observers()
    private let isInterrupted: @MainActor () -> Bool

    private var currentItem: AVPlayerItem?
    private var currentSource: PlaybackEngineSource?
    private var currentGeneration: Int = 0
    private var hasReportedReady = false
    private var isTold = false
    private var pendingSeeks = 0
    private var baseSpeed: Float = 1
    private var lastStatus = AVPlayer.TimeControlStatus.paused

    private var playerObservations: [NSKeyValueObservation] = []
    private var fileObservations: [NSKeyValueObservation] = []
    private var positionObserver: Any?
    private var prefetched: Prefetched?
    private var retiredItems: [(id: ObjectIdentifier, generation: Int)] = []

    /// Monotonic token incremented whenever `currentItem` is assigned, replaced, or cleared, or when all audio
    /// effects turn off, so async `AVAudioMix` attachment and Smart Speed callbacks never apply stale results.
    private var tapGeneration = 0
    private var audioMixRequestedForGeneration: Int?
    private let audioEffects = AudioEffectsState()
    /// Whether Smart Speed is currently boosting `player.rate` above the listener's base speed. Shared with the tap
    /// as it changes, before any `player.rate` change: the tap takes it after a discontinuity.
    private var isSmartSpeedBoosted = false {
        didSet {
            audioEffects.isPlayerBoosted = isSmartSpeedBoosted
            smartSpeedStats.boosting(isSmartSpeedBoosted, at: Date())
        }
    }
    private var smartSpeedStats = SmartSpeedStats()
    private var smartSpeedRateChangedAt: Date?
    private var smartSpeedRateReasons: Set<String> = []
    private var smartSpeedSchedule = SmartSpeedSchedule()
    private var smartSpeedWatch: (player: AVPlayer, token: Any)?

    init(isInterrupted: @escaping @MainActor () -> Bool = { false }) {
        self.isInterrupted = isInterrupted
        observePlayer()
        observeRate()
        observeFiles()
    }

    // MARK: - PlaybackEngine queries

    var currentTime: Double {
        guard let file = currentItem, player.currentItem === file else { return .nan }
        return player.currentTime().seconds
    }

    var duration: Double? {
        guard let seconds = currentItem?.duration.seconds, seconds.isFinite, seconds > 0 else { return nil }
        return seconds
    }

    var bufferedSeconds: Double? {
        guard let file = currentItem else { return nil }
        return buffered(file)
    }

    var transportStatus: PlaybackEngineTransportStatus {
        Self.mapStatus(player.timeControlStatus)
    }

    var isOutOfAudio: Bool {
        player.reasonForWaitingToPlay == .toMinimizeStalls
    }

    var isReady: Bool {
        currentItem?.status == .readyToPlay
    }

    var hasLoadedMedia: Bool {
        currentItem != nil
    }

    var hasFailedLoad: Bool {
        currentItem?.status == .failed
    }

    var isRateNonZero: Bool {
        player.rate != 0
    }

    var chapterAsset: AVAsset? {
        currentItem?.asset
    }

    var loadedURL: URL? {
        (currentItem?.asset as? AVURLAsset)?.url ?? currentSource?.url
    }

    // MARK: - PlaybackEngine commands

    func load(source: PlaybackEngineSource, at position: Double, generation: Int) {
        unload()
        let file = makeFile(source.url)
        invalidateAudioMix()
        currentSource = source
        currentGeneration = generation
        currentItem = file
        hasReportedReady = false
        fileObservations = observe(file)
        player.insert(file, after: nil)
    }

    func play(atRate baseSpeed: Float) {
        self.baseSpeed = baseSpeed
        audioEffects.baseSpeed = baseSpeed
        clearSmartSpeed()
        isTold = true
        player.defaultRate = baseSpeed
        player.play()
        // Now, and not when told of it: the app may be suspended before then.
        playerStatusChanged(at: Date())
    }

    func pause() {
        clearSmartSpeed()
        // First, so that the player pausing is known to have been asked for.
        isTold = false
        player.pause()
    }

    func seek(to seconds: Double, completion: @escaping @MainActor (Bool) -> Void) {
        resetSmartSpeedToBaseRate()
        guard let file = currentItem, file.status == .readyToPlay else {
            if isTold {
                isTold = false
                player.pause()
            }
            completion(false)
            return
        }
        pendingSeeks += 1
        file.seek(to: CMTime(seconds: seconds, preferredTimescale: 1000)) { [weak self] finished in
            DispatchQueue.main.async {
                self?.seekFinished(file: file, finished: finished, completion: completion)
            }
        }
    }

    func setBaseSpeed(_ baseSpeed: Float) {
        self.baseSpeed = baseSpeed
        audioEffects.baseSpeed = baseSpeed
        player.defaultRate = baseSpeed
        clearSmartSpeed()
        // Giving a paused player a rate would play it.
        if isTold, player.rate != 0 {
            player.rate = baseSpeed
        }
    }

    func setAudioEffects(_ effects: PlaybackEngineEffects) {
        let wasSmartSpeed = audioEffects.smartSpeed
        audioEffects.voiceBoost = effects.voiceBoost
        audioEffects.smartSpeed = effects.smartSpeed
        if !effects.smartSpeed && (wasSmartSpeed || isSmartSpeedBoosted) {
            resetSmartSpeedToBaseRate()
        }
        if audioEffects.hasAnyEffect {
            if let file = currentItem, file.status == .readyToPlay {
                attachAudioMixIfNeeded(to: file)
            }
        } else {
            resetSmartSpeedToBaseRate()
            invalidateAudioMix(detachFromFile: true)
        }
    }

    func prepareForReplacement() {
        if let file = currentItem {
            retire(file, generation: currentGeneration)
        }
        isTold = false
        pendingSeeks = 0
        player.pause()
        invalidateAudioMix()
    }

    func unload() {
        if let file = currentItem {
            retire(file, generation: currentGeneration)
        }
        fileObservations = []
        prefetched = nil
        invalidateAudioMix(detachFromFile: true)
        isTold = false
        pendingSeeks = 0
        hasReportedReady = false
        currentItem = nil
        currentSource = nil
        player.pause()
        player.removeAllItems()
    }

    func resetAfterMediaServicesReset() {
        unload()
        playerObservations = []
        if let positionObserver {
            player.removeTimeObserver(positionObserver)
            self.positionObserver = nil
        }
        player = AVQueuePlayer()
        observePlayer()
    }

    func takeStretchSummary(at date: Date) -> PlaybackEngineStretchSummary? {
        guard let details = smartSpeedStats.take(at: date, tap: audioEffects.tapCounts) else { return nil }
        return PlaybackEngineStretchSummary(engine: .standard, legacyDetails: details)
    }

    // MARK: - Next-episode prefetching

    func prefetchNext(source: PlaybackEngineSource, at position: Double, token: Int) -> Bool {
        guard let file = currentItem, player.currentItem === file else { return false }
        let new = makeFile(source.url)
        guard player.canInsert(new, after: file) else { return false }
        let start = position.isFinite ? max(position, 0) : 0
        if start > 0 {
            // Moved before the player has it, it starts from there, whether or not it is ready once it is the
            // player's current file. With no completion handler, as it isn't ready (docs/iphone/listening-changes.md).
            new.seek(
                to: CMTime(seconds: start, preferredTimescale: 1000),
                toleranceBefore: .zero,
                toleranceAfter: .zero,
                completionHandler: nil
            )
        }
        prefetched = Prefetched(token: token, source: source, file: new, observations: observe(new))
        player.insert(new, after: file)
        return true
    }

    func clearPrefetchedNext() {
        guard let file = prefetched?.file else { return }
        prefetched = nil
        // Removing its current file would make it move on. It may have dropped this one already, if it failed.
        if player.currentItem !== file, player.items().contains(file) {
            player.remove(file)
        }
    }

    func promotePrefetchedNext(token: Int, generation: Int) -> PlaybackEnginePromotedPrefetch? {
        guard let fetched = prefetched, fetched.token == token, fetched.file.status != .failed else { return nil }
        player.advanceToNextItem()
        guard player.currentItem === fetched.file else { return nil }
        if let previous = currentItem, previous !== fetched.file {
            retire(previous, generation: currentGeneration)
        }
        prefetched = nil
        fileObservations = fetched.observations
        invalidateAudioMix()
        currentSource = fetched.source
        currentGeneration = generation
        currentItem = fetched.file
        pendingSeeks = 0
        if fetched.file.status == .readyToPlay {
            hasReportedReady = true
            attachAudioMixIfNeeded(to: fetched.file)
            return PlaybackEnginePromotedPrefetch(isReady: true, readyInfo: makeReadyInfo(for: fetched.file))
        }
        hasReportedReady = false
        return PlaybackEnginePromotedPrefetch(isReady: false, readyInfo: nil)
    }

    // MARK: - AVPlayer & AVPlayerItem observation

    private func makeFile(_ url: URL) -> AVPlayerItem {
        let file = AVPlayerItem(url: url)
        // Keeps speech clear and at its own pitch, at any speed the app offers.
        file.audioTimePitchAlgorithm = .timeDomain
        return file
    }

    private func makeReadyInfo(for file: AVPlayerItem) -> PlaybackEngineReadyInfo {
        let seconds = file.duration.seconds
        let duration = (seconds.isFinite && seconds > 0) ? seconds : nil
        return PlaybackEngineReadyInfo(
            duration: duration,
            canPlayFastForward: file.canPlayFastForward,
            canPlaySlowForward: file.canPlaySlowForward,
            isPositionedAtStart: false
        )
    }

    private func observe(_ file: AVPlayerItem) -> [NSKeyValueObservation] {
        [
            file.observe(\.status) { [weak self] file, _ in
                let at = Date()
                DispatchQueue.main.async { self?.fileStatusChanged(file, at: at) }
            },
            file.observe(\.duration) { [weak self] file, _ in
                DispatchQueue.main.async { self?.durationChanged(file) }
            }
        ]
    }

    private func observePlayer() {
        // It never moves on by itself (`QueuePlayer` owns queue advancement).
        player.actionAtItemEnd = .pause
        player.defaultRate = baseSpeed
        lastStatus = .paused
        playerObservations = [
            player.observe(\.timeControlStatus) { [weak self] _, _ in
                let at = Date()
                DispatchQueue.main.async { self?.playerStatusChanged(at: at) }
            },
            player.observe(\.currentItem) { [weak self] _, _ in
                let at = Date()
                DispatchQueue.main.async { self?.currentFileChanged(at: at) }
            },
            // It can come after the status.
            player.observe(\.reasonForWaitingToPlay) { [weak self] _, _ in
                let at = Date()
                DispatchQueue.main.async { self?.waitingReasonChanged(at: at) }
            },
            player.observe(\.status) { [weak self] player, _ in
                let at = Date()
                guard let error = player.error else { return }
                let failure = Failure(error)
                DispatchQueue.main.async {
                    self?.callbacks.onLog?("player failed", at, ["error": .failure(failure)])
                }
            }
        ]
        let interval = CMTime(seconds: Self.positionSeconds, preferredTimescale: 1000)
        positionObserver = player.addPeriodicTimeObserver(forInterval: interval, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated { self?.periodicTick() }
        }
    }

    private func observeRate() {
        observers.observe(AVPlayer.rateDidChangeNotification) { [weak self] notification, at in
            guard let self, (notification.object as? AVPlayer) === self.player else { return }
            self.pauseIfStartedByItself()
            let reason = notification.userInfo?[AVPlayer.rateDidChangeReasonKey] as? String
            // The app's own changes have lines already. Of the rest, this can be the only sign.
            guard let reason, reason != AVPlayer.RateDidChangeReason.setRateCalled.rawValue else { return }
            // Apple doesn't say which reason `playImmediately(atRate:)` gives. If it is another, Smart Speed's own
            // changes would write a line each: the first with each reason is written, and says so.
            if let changedAt = self.smartSpeedRateChangedAt,
               (0..<Self.smartSpeedRateWindow).contains(at.timeIntervalSince(changedAt)),
               reason != AVPlayer.RateDidChangeReason.audioSessionInterrupted.rawValue {
                guard self.smartSpeedRateReasons.insert(reason).inserted else { return }
                self.callbacks.onLog?("rate changed", at, ["why": .name(reason), "after": "smart-speed"])
                return
            }
            self.callbacks.onLog?("rate changed", at, ["why": .name(reason)])
            // It can come before the session's own notifications. Told of late, it can also be about an
            // interruption that playback has carried on after.
            if reason == AVPlayer.RateDidChangeReason.audioSessionInterrupted.rawValue, self.player.rate == 0 {
                self.callbacks.onAudioSessionInterrupted?(at)
            }
        }
    }

    private func observeFiles() {
        observers.observe(AVPlayerItem.didPlayToEndTimeNotification) { [weak self] notification, at in
            guard let self, let file = notification.object as? AVPlayerItem else { return }
            guard let generation = self.generation(for: file) else { return }
            self.callbacks.onEnded?(generation, at)
        }
        observers.observe(AVPlayerItem.failedToPlayToEndTimeNotification) { [weak self] notification, at in
            guard let self, let file = notification.object as? AVPlayerItem, file === self.currentItem else { return }
            let error = notification.userInfo?[AVPlayerItemFailedToPlayToEndTimeErrorKey] as? Error
            self.callbacks.onFailed?(self.currentGeneration, error, at)
        }
        observers.observe(AVPlayerItem.playbackStalledNotification) { [weak self] notification, at in
            guard let self, let file = notification.object as? AVPlayerItem, file === self.currentItem else { return }
            self.resetSmartSpeedToBaseRate()
            self.callbacks.onStalled?(self.currentGeneration, at)
        }
        observers.observe(AVPlayerItem.newErrorLogEntryNotification) { [weak self] notification, at in
            guard let self, let file = notification.object as? AVPlayerItem, file === self.currentItem else { return }
            let generation = self.currentGeneration
            file.fetchErrorLog { [weak self] log in
                guard let entry = log?.events.last else { return }
                // Its comment and address are never looked at. This may not be the entry that this was told of.
                let failure = Failure(NSError(domain: entry.errorDomain, code: entry.errorStatusCode))
                DispatchQueue.main.async {
                    guard let self, file === self.currentItem else { return }
                    self.callbacks.onNetworkError?(generation, failure, at)
                }
            }
        }
    }

    private func seekFinished(
        file: AVPlayerItem,
        finished: Bool,
        completion: @escaping @MainActor (Bool) -> Void
    ) {
        if file === currentItem, pendingSeeks > 0 {
            pendingSeeks -= 1
        }
        completion(finished)
    }

    /// Apple doesn't say whether its player can start again by itself after an interruption. Only `QueuePlayer`'s
    /// `startIfAble` starts it, so that nothing plays that isn't wanted.
    private func pauseIfStartedByItself() {
        // Its rate changes at once with `pause()`, though its status may not.
        guard player.rate != 0, !isTold else { return }
        callbacks.onLog?("player started by itself, so paused", Date(), [:])
        player.pause()
    }

    private func playerStatusChanged(at: Date) {
        pauseIfStartedByItself()
        let status = player.timeControlStatus
        guard status != lastStatus else { return }
        lastStatus = status
        smartSpeedStats.statusChanged(
            isWaiting: status == .waitingToPlayAtSpecifiedRate,
            isPlaying: status == .playing,
            at: at
        )
        let pausedItself = status == .paused && player.rate == 0 && isTold
        callbacks.onStatusChanged?(
            currentGeneration,
            Self.mapStatus(status),
            isOutOfAudio,
            pausedItself,
            at
        )
    }

    private func waitingReasonChanged(at: Date) {
        callbacks.onStatusChanged?(
            currentGeneration,
            Self.mapStatus(player.timeControlStatus),
            isOutOfAudio,
            false,
            at
        )
    }

    /// Apple's player is said to drop a file that fails, and it could then play the one after it. That is a failure
    /// of the loaded episode, and not its end.
    private func currentFileChanged(at: Date) {
        guard let prefetched, player.currentItem === prefetched.file, let file = currentItem else { return }
        player.pause()
        callbacks.onLog?("player moved on by itself, so paused", at, [:])
        callbacks.onFailed?(currentGeneration, file.error, at)
    }

    private func fileStatusChanged(_ file: AVPlayerItem, at: Date) {
        if let prefetched, file === prefetched.file, file.status == .failed {
            callbacks.onPrefetchFailed?(prefetched.token, file.error, at)
        }
        guard file === currentItem else { return }
        switch file.status {
        case .readyToPlay:
            guard !hasReportedReady else { return }
            hasReportedReady = true
            attachAudioMixIfNeeded(to: file)
            callbacks.onReady?(currentGeneration, makeReadyInfo(for: file), at)
        case .failed:
            callbacks.onFailed?(currentGeneration, file.error, at)
        default:
            break
        }
    }

    private func durationChanged(_ file: AVPlayerItem) {
        guard file === currentItem else { return }
        let seconds = file.duration.seconds
        guard seconds.isFinite, seconds > 0 else { return }
        callbacks.onDurationChanged?(currentGeneration, seconds)
    }

    private func periodicTick() {
        guard isTold, player.timeControlStatus == .playing else { return }
        let seconds = currentTime
        callbacks.onPeriodicPosition?(currentGeneration, seconds)
        checkSmartSpeed(at: seconds)
    }

    // MARK: - Audio processing tap & legacy Smart Speed rate modulation

    /// Attaches an `AVAudioMix` with an `MTAudioProcessingTap` off the main queue when any audio effect is active.
    /// Leaves `audioMix` unset when all effects are off, and degrades silently to normal unprocessed playback if
    /// the file's format does not support tap attachment (such as HLS).
    private func attachAudioMixIfNeeded(to file: AVPlayerItem) {
        guard audioEffects.hasAnyEffect, file.audioMix == nil else { return }
        let generation = tapGeneration
        guard audioMixRequestedForGeneration != generation else { return }
        audioEffects.baseSpeed = baseSpeed
        let isCopy = currentSource?.isCopy == true
        let from: LogValue = isCopy ? "stored" : "stream"
        audioMixRequestedForGeneration = generation
        let asset = file.asset
        let effects = audioEffects
        let onSmartSpeedChange: @Sendable (SmartSpeedTransition) -> Void = { [weak self] transition in
            MainActor.assumeIsolated {
                self?.smartSpeedChanged(transition)
            }
        }
        let onPrepareFailure: @Sendable (AudioProcessingTap.PrepareFailure) -> Void = { [weak self] failure in
            MainActor.assumeIsolated {
                self?.audioTapPrepareFailed(failure, isCopy: isCopy)
            }
        }
        Task { [weak self] in
            let result: Result<AVAudioMix, Error>
            do {
                result = .success(try await AudioProcessingTap.makeAudioMix(
                    for: asset,
                    effects: effects,
                    generation: generation,
                    onSmartSpeedChange: onSmartSpeedChange,
                    onPrepareFailure: onPrepareFailure
                ))
            } catch {
                result = .failure(error)
            }
            self?.audioMixBuilt(result, for: file, generation: generation, from: from)
        }
    }

    /// Invalidates any in-flight or attached audio processing tap for the current file generation
    /// and clears Smart Speed state without altering `player.rate`.
    private func invalidateAudioMix(detachFromFile: Bool = false) {
        tapGeneration += 1
        if detachFromFile { currentItem?.audioMix = nil }
        audioMixRequestedForGeneration = nil
        clearSmartSpeed()
    }

    private func clearSmartSpeed() {
        isSmartSpeedBoosted = false
        smartSpeedStats.cancelRateChange()
        smartSpeedSchedule.clear()
        stopWatchingSmartSpeed()
        audioEffects.requestReset()
    }

    private func resetSmartSpeedToBaseRate() {
        let wasBoosted = isSmartSpeedBoosted
        clearSmartSpeed()
        if let rate = SmartSpeedRatePolicy.rateOnReset(
            wasBoosted: wasBoosted,
            isTold: isTold,
            currentRate: player.rate,
            baseSpeed: baseSpeed,
            isInterrupted: isInterrupted()
        ) {
            player.rate = rate
        }
    }

    private func smartSpeedChanged(_ transition: SmartSpeedTransition) {
        guard transition.generation == tapGeneration, let currentItem, player.currentItem === currentItem else {
            return
        }
        smartSpeedSchedule.unboostLeadSeconds = SmartSpeedController.unboostLeadSeconds(baseSpeed: baseSpeed)
        smartSpeedSchedule.add(transition)
        applyDueSmartSpeed()
    }

    private func applyDueSmartSpeed(reached: Double = -.infinity) {
        stopWatchingSmartSpeed()
        let seconds = currentTime
        guard !seconds.isNaN else { return }
        if let transition = smartSpeedSchedule.takeDue(at: max(seconds, reached)) {
            applySmartSpeed(transition)
        }
        guard let next = smartSpeedSchedule.nextDueTime else { return }
        if next <= currentTime {
            applyDueSmartSpeed(reached: next)
            return
        }
        let watched: AVPlayer = player
        let time = NSValue(time: CMTime(seconds: next, preferredTimescale: 1000))
        let token = watched.addBoundaryTimeObserver(forTimes: [time], queue: .main) { [weak self] in
            MainActor.assumeIsolated { self?.applyDueSmartSpeed(reached: next) }
        }
        smartSpeedWatch = (watched, token)
    }

    private func stopWatchingSmartSpeed() {
        guard let smartSpeedWatch else { return }
        smartSpeedWatch.player.removeTimeObserver(smartSpeedWatch.token)
        self.smartSpeedWatch = nil
    }

    private func applySmartSpeed(_ transition: SmartSpeedTransition) {
        let hasCurrentItem = currentItem != nil && player.currentItem === currentItem
        let seconds = currentTime
        // A stored copy is all there.
        let bufferedSeconds = currentSource?.isCopy == true
            ? Double.infinity
            : currentItem.map { self.buffered($0) } ?? 0
        let playbackStatus: PlaybackStatus = isTold
            ? (player.timeControlStatus == .playing ? .playing : .waiting)
            : .paused
        let context = SmartSpeedRatePolicy.Context(
            currentGeneration: tapGeneration,
            hasCurrentItem: hasCurrentItem,
            smartSpeedEnabled: audioEffects.smartSpeed,
            isWanted: isTold,
            isTold: isTold,
            status: playbackStatus,
            currentRate: player.rate,
            baseSpeed: baseSpeed,
            lookAheadSeconds: audioEffects.analysedThrough - seconds,
            bufferedSeconds: bufferedSeconds,
            isMoving: pendingSeeks > 0,
            isInterrupted: isInterrupted()
        )
        let wasBoosted = isSmartSpeedBoosted
        let decision = SmartSpeedRatePolicy.decide(transition: transition, context: context)
        if let refusal = decision.refused {
            smartSpeedStats.refused(refusal)
        }
        if let nextBoosted = decision.nextBoosted {
            isSmartSpeedBoosted = nextBoosted
        }
        if let rate = decision.rateToApply {
            let now = Date()
            smartSpeedStats.rateChanged(at: now, playhead: seconds, rate: Double(rate), isBoost: transition.isBoosted)
            smartSpeedRateChangedAt = now
            if decision.playsImmediately {
                player.playImmediately(atRate: rate)
            } else {
                player.rate = rate
            }
            if transition.isBoosted { smartSpeedStats.boosted() }
        }
        if !transition.isBoosted, wasBoosted, let mediaTime = transition.mediaTime {
            smartSpeedStats.left(lateBy: seconds - mediaTime)
        }
    }

    private func checkSmartSpeed(at seconds: Double) {
        smartSpeedStats.played(at: Date(), playhead: seconds)
        let ahead = audioEffects.analysedThrough - seconds
        if audioEffects.smartSpeed { smartSpeedStats.sampled(lookAhead: ahead) }
        if isSmartSpeedBoosted, !(ahead >= 0) {
            smartSpeedStats.watchdogEnded()
            resetSmartSpeedToBaseRate()
            return
        }
        if let next = smartSpeedSchedule.nextDueTime, next <= seconds {
            applyDueSmartSpeed()
        }
    }

    private func audioTapPrepareFailed(_ failure: AudioProcessingTap.PrepareFailure, isCopy: Bool) {
        guard failure.generation == tapGeneration else { return }
        let from: LogValue = isCopy ? "stored" : "stream"
        switch failure.reason {
        case .unsupportedFormat:
            callbacks.onLog?("audio effects not prepared", Date(), ["why": "unsupported-format", "from": from])
        case .componentNotFound(let subType):
            callbacks.onLog?("audio effects not prepared", Date(), [
                "why": "component-not-found", "component": .whole(Int(subType)), "from": from
            ])
        case .audioUnitFailure(let status):
            let osError = NSError(domain: NSOSStatusErrorDomain, code: Int(status))
            callbacks.onLog?("audio effects not prepared", Date(), ["error": .failure(Failure(osError)), "from": from])
        }
    }

    private func audioMixBuilt(
        _ result: Result<AVAudioMix, Error>,
        for file: AVPlayerItem,
        generation: Int,
        from: LogValue
    ) {
        guard generation == tapGeneration, file === currentItem else { return }
        switch result {
        case .success(let mix):
            guard audioEffects.hasAnyEffect else {
                audioMixRequestedForGeneration = nil
                return
            }
            file.audioMix = mix
        case .failure(let error):
            if let reason = error as? AudioProcessingTap.FailureReason {
                switch reason {
                case .noAudioTrack:
                    callbacks.onLog?("audio effects not attached", Date(), ["why": "no-audio-track", "from": from])
                case .tapCreationFailed(let status):
                    let osError = NSError(domain: NSOSStatusErrorDomain, code: Int(status))
                    callbacks.onLog?("audio effects not attached", Date(), ["error": .failure(Failure(osError)), "from": from])
                }
            } else {
                callbacks.onLog?("audio effects not attached", Date(), ["error": .failure(Failure(error)), "from": from])
            }
        }
    }

    // MARK: - Helpers

    private func retire(_ file: AVPlayerItem, generation: Int) {
        let id = ObjectIdentifier(file)
        retiredItems.removeAll { $0.id == id }
        retiredItems.append((id: id, generation: generation))
        if retiredItems.count > Self.maxRetiredItems {
            retiredItems.removeFirst(retiredItems.count - Self.maxRetiredItems)
        }
    }

    private func generation(for file: AVPlayerItem) -> Int? {
        if file === currentItem { return currentGeneration }
        let id = ObjectIdentifier(file)
        return retiredItems.last { $0.id == id }?.generation
    }

    /// How many seconds are loaded past the position.
    private func buffered(_ file: AVPlayerItem) -> Double {
        let now = player.currentTime()
        let range = file.loadedTimeRanges.map(\.timeRangeValue).first { $0.containsTime(now) }
        let seconds = range.map { ($0.end - now).seconds } ?? 0
        return seconds.isFinite ? seconds : 0
    }

    private static func mapStatus(_ status: AVPlayer.TimeControlStatus) -> PlaybackEngineTransportStatus {
        switch status {
        case .paused: return .paused
        case .waitingToPlayAtSpecifiedRate: return .waiting
        case .playing: return .playing
        @unknown default: return .paused
        }
    }
}
