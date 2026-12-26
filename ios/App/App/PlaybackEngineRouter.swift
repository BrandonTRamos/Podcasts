import AVFoundation
import Foundation

/// Whether the custom sample-buffer playback engine can handle a given source.
enum CustomEngineAvailability: Equatable, Sendable {
    /// Custom engine is present and supports this source.
    case supported
    /// Custom engine is not enabled for this source category (silent standard-engine routing, no fallback log).
    case unavailable
    /// Custom engine cannot decode this source (routes to standard engine, locks fallback for load, logs once).
    case unsupported(PlaybackEngineFallbackReason)
}

/// Pure-Swift helpers for evaluating source compatibility with the custom playback engine.
enum PlaybackEngineSupport {
    /// Returns true if the URL's path extension identifies an HLS playlist (`.m3u8` or `.m3u`).
    static func isHLSURL(_ url: URL) -> Bool {
        let ext = url.pathExtension.lowercased()
        return ext == "m3u8" || ext == "m3u"
    }
}

/// Pure-Swift dual-engine routing policy deciding whether a load uses the standard `AVQueuePlayer` engine
/// or the custom sample-buffer PCM engine.
///
/// Compiles on both macOS (`AppTests`) and iOS (`App`) with zero `UIKit`, `Capacitor`, or `AVAudioSession` imports.
enum DualEngineRoutingPolicy {
    struct Decision: Equatable, Sendable {
        let engine: PlaybackEngineKind
        /// Non-nil only on the first unsupported-source fallback for a load, so the caller records one sanitized log line.
        let fallbackReason: PlaybackEngineFallbackReason?
        /// True when the load should remain locked to the standard engine for its remainder.
        var locksFallback: Bool { fallbackReason != nil }
    }

    static func decide(
        effects: PlaybackEngineEffects,
        source: PlaybackEngineSource,
        availability: CustomEngineAvailability,
        fallbackLockedForLoad: Bool
    ) -> Decision {
        guard source.book == nil, effects.smartSpeed || effects.skipsAds(in: source), !fallbackLockedForLoad else {
            return Decision(engine: .standard, fallbackReason: nil)
        }
        switch availability {
        case .supported:
            return Decision(engine: .sampleBuffer, fallbackReason: nil)
        case .unavailable:
            return Decision(engine: .standard, fallbackReason: nil)
        case .unsupported(let reason):
            return Decision(engine: .standard, fallbackReason: reason)
        }
    }
}

/// Describes a live handoff between playback engines (either from a Smart Speed toggle or an automatic fallback).
struct PlaybackEngineHandoff: Equatable, Sendable {
    let from: PlaybackEngineKind
    let to: PlaybackEngineKind
    let position: Double
    /// True when the episode was wanted (playing or waiting to play); false when paused.
    let resumePlayback: Bool
    let generation: Int
    /// Non-nil when the handoff was triggered by an automatic unsupported-format / HLS fallback.
    let fallbackReason: PlaybackEngineFallbackReason?
}

/// Result of loading a source through `DualEngineCoordinator`.
struct PlaybackEngineLoadResult: Equatable, Sendable {
    let engine: PlaybackEngineKind
    let generation: Int
    let fallbackReason: PlaybackEngineFallbackReason?
}

/// Outcome of updating live audio effects through `DualEngineCoordinator`.
enum AudioEffectsUpdateResult: Equatable, Sendable {
    /// Effects were applied directly on the currently active engine without switching engines.
    case updatedInPlace(engine: PlaybackEngineKind)
    /// Smart Speed toggled across engine boundaries and handed off at the exact media position.
    case handedOff(PlaybackEngineHandoff)
}

/// Main-actor coordinator that owns the standard `AVQueuePlayer` engine and a lazily instantiated custom
/// sample-buffer engine, enforcing routing rules, live toggle handoffs, one-shot fallback, and stale-generation
/// callback isolation.
///
/// Compiles on both macOS (`AppTests`) and iOS (`App`) with zero `UIKit`, `Capacitor`, or `AVAudioSession` imports.
@MainActor
final class DualEngineCoordinator {
    private let standardEngine: any PlaybackEngine
    private var customEngine: (any PlaybackEngine)?
    private let makeCustomEngine: @MainActor () -> (any PlaybackEngine)?
    private let customEngineAvailability: @MainActor (PlaybackEngineSource) -> CustomEngineAvailability

    private(set) var activeKind: PlaybackEngineKind = .standard
    private(set) var activeSource: PlaybackEngineSource?
    private(set) var effects = PlaybackEngineEffects()
    private(set) var baseSpeed: Float = 1
    private(set) var currentGeneration: Int = 0
    /// Once a load falls back to the standard engine due to an unsupported format or HLS stream, it stays on
    /// the standard engine for the remainder of that load without ping-ponging.
    private(set) var fallbackLockedForLoad: Bool = false
    /// Tracks whether playback is currently intended across handoffs and fallbacks (never starts while paused).
    private(set) var isPlaybackIntended: Bool = false
    private var lastLoadPosition: Double = 0
    private var stretchStats = SmartSpeedStats()

    /// Lifecycle callbacks forwarded from the active engine (with stale-generation filtering).
    var callbacks = PlaybackEngineCallbacks()
    /// Called whenever a live Smart Speed toggle or automatic fallback switches engines mid-episode.
    var onEngineSwitched: (@MainActor (_ handoff: PlaybackEngineHandoff, _ at: Date) -> Void)?
    /// Called once per load (or live engine switch) with strictly sanitized engine selection details.
    var onEngineSelected: (@MainActor (_ details: LogDetails, _ at: Date) -> Void)?
    /// Called once per load when an unsupported format or HLS stream falls back to the standard engine.
    /// Details contain strictly sanitized `StaticString`/`LogValue` entries with zero URLs.
    var onFallbackLogged: (@MainActor (_ details: LogDetails, _ at: Date) -> Void)?
    /// Optional exact episode position provider (e.g. `QueuePlayer`'s `Place`-backed position) used during
    /// asynchronous fallback handoffs.
    var positionProvider: (@MainActor () -> Double)?
    /// Optional playing-intent provider (e.g. `QueuePlayer`'s `loaded?.isWanted`) used during asynchronous fallbacks.
    var playbackIntentProvider: (@MainActor () -> Bool)?

    init(
        standardEngine: any PlaybackEngine,
        makeCustomEngine: @escaping @MainActor () -> (any PlaybackEngine)? = { nil },
        customEngineAvailability: @escaping @MainActor (PlaybackEngineSource) -> CustomEngineAvailability = { _ in .unavailable }
    ) {
        self.standardEngine = standardEngine
        self.makeCustomEngine = makeCustomEngine
        self.customEngineAvailability = customEngineAvailability
        attachCallbacks(to: standardEngine, kind: .standard)
    }

    var activeEngine: any PlaybackEngine {
        activeKind == .sampleBuffer ? (customEngine ?? standardEngine) : standardEngine
    }

    // The engines work in file seconds. Keep the episode's original clock for
    // the queue, saved places, external chapters and transcript links.
    var currentTime: Double { sourceTime(forEdited: activeEngine.currentTime) }
    var duration: Double? { activeSource?.manifest?.timeline?.sourceDurationSeconds ?? activeEngine.duration }
    var editedDuration: Double? {
        if let manifest = activeSource?.manifest, manifest.timeline != nil { return manifest.durationSeconds }
        return activeEngine.duration
    }

    func sourceTime(forEdited seconds: Double) -> Double {
        activeSource?.manifest?.sourceTime(forEdited: seconds) ?? seconds
    }

    func editedTime(forSource seconds: Double) -> Double {
        activeSource?.manifest?.editedTime(forSource: seconds) ?? seconds
    }

    /// Keep unaffected saved positions exact. In particular, preserve positions
    /// from longer recordings so Place can recognize and recover those.
    func normalizedPosition(_ seconds: Double) -> Double {
        guard let timeline = activeSource?.manifest?.timeline else { return seconds }
        var position = seconds
        for gap in timeline.removed {
            if position < gap.start { break }
            if position < gap.end { position = gap.end }
        }
        return position
    }

    func skipping(_ seconds: Double, from position: Double) -> Double {
        sourceTime(forEdited: editedTime(forSource: position) + seconds)
    }

    private func sourceReadyInfo(_ info: PlaybackEngineReadyInfo) -> PlaybackEngineReadyInfo {
        guard let timeline = activeSource?.manifest?.timeline else { return info }
        return PlaybackEngineReadyInfo(
            duration: timeline.sourceDurationSeconds, canPlayFastForward: info.canPlayFastForward,
            canPlaySlowForward: info.canPlaySlowForward, isPositionedAtStart: info.isPositionedAtStart
        )
    }

    var bufferedSeconds: Double? { activeEngine.bufferedSeconds }
    var transportStatus: PlaybackEngineTransportStatus { activeEngine.transportStatus }
    var isOutOfAudio: Bool { activeEngine.isOutOfAudio }
    var isReady: Bool { activeEngine.isReady }
    var hasLoadedMedia: Bool { activeEngine.hasLoadedMedia }
    var hasFailedLoad: Bool { activeEngine.hasFailedLoad }
    var isRateNonZero: Bool { activeEngine.isRateNonZero }
    var chapterAsset: AVAsset? { activeEngine.chapterAsset }
    var loadedURL: URL? { activeEngine.loadedURL }

    /// Formats strictly sanitized playback log details for engine selection (never contains URLs).
    static func selectionLogDetails(
        engine: PlaybackEngineKind,
        source: PlaybackEngineSource
    ) -> LogDetails {
        [
            "engine": .word(engine.logWord),
            "from": .word(source.fromWord)
        ]
    }

    /// Formats strictly sanitized playback log details for an engine fallback (never contains URLs).
    static func fallbackLogDetails(
        reason: PlaybackEngineFallbackReason,
        source: PlaybackEngineSource
    ) -> LogDetails {
        [
            "reason": .word(reason.logWord),
            "from": .word(source.fromWord),
            "to": .word(PlaybackEngineKind.standard.logWord)
        ]
    }

    /// Loads `source` at `position` seconds on the engine chosen by `DualEngineRoutingPolicy`.
    ///
    /// Pass `resetFallback: true` for a new episode or source swap, and `false` for retries of the same load.
    @discardableResult
    func load(
        source: PlaybackEngineSource,
        at position: Double,
        resetFallback: Bool = true,
        atDate date: Date = Date()
    ) -> PlaybackEngineLoadResult {
        let start = position.isFinite ? max(position, 0) : 0
        if resetFallback {
            fallbackLockedForLoad = false
        }
        let decision = route(source, locked: fallbackLockedForLoad)
        let chosenKind = resolveTargetKind(for: decision.engine)
        let outgoingKind = activeKind
        if outgoingKind != chosenKind {
            let outgoing = activeEngine
            outgoing.pause()
            outgoing.unload()
        }
        record(decision, source: source, selection: resetFallback || outgoingKind != chosenKind ? chosenKind : nil, at: date)
        activeKind = chosenKind
        activeSource = source
        loadActive(source, at: start, effects: effects)
        return PlaybackEngineLoadResult(
            engine: chosenKind,
            generation: currentGeneration,
            fallbackReason: decision.fallbackReason
        )
    }

    /// Swaps the loaded episode's source (e.g. stream to local downloaded copy) at the exact current position,
    /// resetting any stream-specific fallback lock while preserving playing/paused intent and active settings.
    @discardableResult
    func swapSource(
        to newSource: PlaybackEngineSource,
        at position: Double? = nil,
        isWanted: Bool? = nil,
        atDate date: Date = Date()
    ) -> PlaybackEngineLoadResult {
        let exactPosition = resolvedPosition(explicit: position)
        let shouldResume = isWanted ?? playbackIntentProvider?() ?? isPlaybackIntended
        let result = load(source: newSource, at: exactPosition, resetFallback: true, atDate: date)
        isPlaybackIntended = shouldResume
        return result
    }

    /// Updates live Voice Boost and Smart Speed flags.
    ///
    /// - Toggling Voice Boost never switches engines.
    /// - Toggling Smart Speed across engine boundaries hands off at `position` while preserving `isWanted`
    ///   (never starting playback while paused).
    @discardableResult
    func setAudioEffects(
        _ newEffects: PlaybackEngineEffects,
        at position: Double? = nil,
        isWanted: Bool? = nil,
        atDate date: Date = Date()
    ) -> AudioEffectsUpdateResult {
        effects = newEffects
        guard let source = activeSource, activeEngine.hasLoadedMedia else {
            activeEngine.setAudioEffects(newEffects)
            return .updatedInPlace(engine: activeKind)
        }
        let decision = route(source, locked: fallbackLockedForLoad)
        record(decision, source: source, selection: nil, at: date)
        let targetKind = resolveTargetKind(for: decision.engine)
        if targetKind == activeKind {
            activeEngine.setAudioEffects(newEffects)
            return .updatedInPlace(engine: activeKind)
        }
        let exactPosition = resolvedPosition(explicit: position)
        let shouldResume = isWanted ?? playbackIntentProvider?() ?? isPlaybackIntended
        let outgoingKind = activeKind
        let outgoingEngine = activeEngine
        if let summary = takeStretchSummary(at: date) { callbacks.onStretchSummary?(summary, date) }
        outgoingEngine.pause()
        outgoingEngine.unload()
        return .handedOff(handoff(
            from: outgoingKind, to: targetKind, source: source, position: exactPosition,
            resume: shouldResume, effects: newEffects, fallback: nil, at: date
        ))
    }

    func play(atRate speed: Float) {
        baseSpeed = speed
        isPlaybackIntended = true
        activeEngine.play(atRate: speed)
    }

    func pause() {
        isPlaybackIntended = false
        activeEngine.pause()
    }

    /// The seek or load that follows will flush the renderer. Do not switch engines here.
    func setManualPosition(_ seconds: Double?) {
        guard effects.manualPosition != seconds else { return }
        effects.manualPosition = seconds
        activeEngine.setAudioEffects(effects)
    }

    func seek(to seconds: Double, completion: @escaping @MainActor (Bool) -> Void) {
        activeEngine.seek(to: editedTime(forSource: seconds), completion: completion)
    }

    func setBaseSpeed(_ speed: Float) {
        baseSpeed = speed
        activeEngine.setBaseSpeed(speed)
    }

    func prepareForReplacement() {
        isPlaybackIntended = false
        // The next selection may be waiting for a grant. Seeks during that
        // lookup must never be translated through the previous episode's cuts.
        activeSource = nil
        activeEngine.prepareForReplacement()
    }

    func unload() {
        isPlaybackIntended = false
        activeSource = nil
        currentGeneration += 1
        standardEngine.unload()
        customEngine?.unload()
    }

    func resetAfterMediaServicesReset() {
        isPlaybackIntended = false
        activeSource = nil
        currentGeneration += 1
        standardEngine.resetAfterMediaServicesReset()
        customEngine?.resetAfterMediaServicesReset()
    }

    func takeStretchSummary(at date: Date) -> PlaybackEngineStretchSummary? {
        if let summary = activeEngine.takeStretchSummary(at: date) {
            stretchStats.merge(summary)
        }
        return stretchStats.takeSummary()
    }

    var supportsPrefetch: Bool {
        activeEngine.supportsPrefetch
    }

    func prefetchNext(source: PlaybackEngineSource, at position: Double, token: Int) -> Bool {
        let start = source.manifest?.editedTime(forSource: position) ?? position
        return activeEngine.prefetchNext(source: source, at: start, token: token)
    }

    func clearPrefetchedNext() {
        standardEngine.clearPrefetchedNext()
        customEngine?.clearPrefetchedNext()
    }

    /// Promotes a prefetched next episode if the next episode's routing policy selects the currently active engine.
    /// Otherwise clears the prefetched item and returns `nil` so the caller loads the next episode on the target engine.
    func promotePrefetchedNext(
        token: Int,
        source: PlaybackEngineSource,
        at position: Double,
        atDate date: Date = Date()
    ) -> (generation: Int, promoted: PlaybackEnginePromotedPrefetch)? {
        let decision = route(source, locked: false)
        let targetKind = resolveTargetKind(for: decision.engine)
        guard targetKind == activeKind else {
            activeEngine.clearPrefetchedNext()
            return nil
        }
        let nextGeneration = currentGeneration + 1
        guard let promoted = activeEngine.promotePrefetchedNext(token: token, generation: nextGeneration) else {
            return nil
        }
        fallbackLockedForLoad = false
        record(decision, source: source, selection: targetKind, at: date)
        currentGeneration = nextGeneration
        activeSource = source
        lastLoadPosition = position.isFinite ? max(position, 0) : 0
        activeEngine.setBaseSpeed(baseSpeed)
        activeEngine.setAudioEffects(effects)
        return (nextGeneration, PlaybackEnginePromotedPrefetch(
            isReady: promoted.isReady, readyInfo: promoted.readyInfo.map(sourceReadyInfo)
        ))
    }

    // MARK: - Internal helpers

    private func route(_ source: PlaybackEngineSource, locked: Bool) -> DualEngineRoutingPolicy.Decision {
        DualEngineRoutingPolicy.decide(
            effects: effects, source: source, availability: customEngineAvailability(source),
            fallbackLockedForLoad: locked
        )
    }

    private func record(
        _ decision: DualEngineRoutingPolicy.Decision, source: PlaybackEngineSource,
        selection: PlaybackEngineKind?, at date: Date
    ) {
        if let reason = decision.fallbackReason {
            fallbackLockedForLoad = true
            stretchStats.recordFallback()
            onFallbackLogged?(Self.fallbackLogDetails(reason: reason, source: source), date)
        } else if let selection {
            onEngineSelected?(Self.selectionLogDetails(engine: selection, source: source), date)
        }
    }

    private func loadActive(_ source: PlaybackEngineSource, at position: Double, effects: PlaybackEngineEffects) {
        lastLoadPosition = position
        currentGeneration += 1
        let engine = activeEngine
        engine.setBaseSpeed(baseSpeed)
        engine.setAudioEffects(effects)
        engine.load(source: source, at: editedTime(forSource: position), generation: currentGeneration)
    }

    @discardableResult
    private func handoff(
        from: PlaybackEngineKind, to: PlaybackEngineKind, source: PlaybackEngineSource,
        position: Double, resume: Bool, effects: PlaybackEngineEffects,
        fallback: PlaybackEngineFallbackReason?, at date: Date
    ) -> PlaybackEngineHandoff {
        activeKind = to
        isPlaybackIntended = resume
        loadActive(source, at: position, effects: effects)
        if fallback == nil { onEngineSelected?(Self.selectionLogDetails(engine: to, source: source), date) }
        let handoff = PlaybackEngineHandoff(
            from: from, to: to, position: position, resumePlayback: resume,
            generation: currentGeneration, fallbackReason: fallback
        )
        onEngineSwitched?(handoff, date)
        return handoff
    }

    private func resolveTargetKind(for desired: PlaybackEngineKind) -> PlaybackEngineKind {
        guard desired == .sampleBuffer else { return .standard }
        if customEngine == nil, let created = makeCustomEngine() {
            attachCallbacks(to: created, kind: .sampleBuffer)
            customEngine = created
        }
        return customEngine != nil ? .sampleBuffer : .standard
    }

    private func resolvedPosition(explicit: Double?) -> Double {
        if let explicit, explicit.isFinite {
            return max(explicit, 0)
        }
        if let provided = positionProvider?(), provided.isFinite {
            return max(provided, 0)
        }
        let engineTime = currentTime
        if engineTime.isFinite {
            return max(engineTime, 0)
        }
        return lastLoadPosition
    }

    private func attachCallbacks(to engine: any PlaybackEngine, kind: PlaybackEngineKind) {
        var engineCallbacks = PlaybackEngineCallbacks()
        engineCallbacks.onReady = { [weak self] generation, info, at in
            guard let self, kind == self.activeKind, generation == self.currentGeneration else { return }
            self.callbacks.onReady?(generation, self.sourceReadyInfo(info), at)
        }
        engineCallbacks.onDurationChanged = { [weak self] generation, duration in
            guard let self, kind == self.activeKind, generation == self.currentGeneration else { return }
            self.callbacks.onDurationChanged?(generation, self.activeSource?.manifest?.timeline?.sourceDurationSeconds ?? duration)
        }
        engineCallbacks.onStatusChanged = { [weak self] generation, status, isOutOfAudio, pausedItself, at in
            guard let self, kind == self.activeKind, generation == self.currentGeneration else { return }
            self.callbacks.onStatusChanged?(generation, status, isOutOfAudio, pausedItself, at)
        }
        engineCallbacks.onPeriodicPosition = { [weak self] generation, seconds in
            guard let self, kind == self.activeKind, generation == self.currentGeneration else { return }
            self.callbacks.onPeriodicPosition?(generation, self.sourceTime(forEdited: seconds))
        }
        engineCallbacks.onAdSkipped = { [weak self] generation, interval in
            guard let self, kind == self.activeKind, generation == self.currentGeneration else { return }
            self.callbacks.onAdSkipped?(generation, interval)
        }
        // Always forward `onEnded` with its generation so `QueuePlayer`'s `Left` check can classify a late
        // end notification for an episode that was just replaced.
        engineCallbacks.onEnded = { [weak self] generation, at in
            self?.callbacks.onEnded?(generation, at)
        }
        engineCallbacks.onFailed = { [weak self] generation, error, at in
            guard let self, kind == self.activeKind, generation == self.currentGeneration else { return }
            self.callbacks.onFailed?(generation, error, at)
        }
        engineCallbacks.onStalled = { [weak self] generation, at in
            guard let self, kind == self.activeKind, generation == self.currentGeneration else { return }
            self.callbacks.onStalled?(generation, at)
        }
        engineCallbacks.onNetworkError = { [weak self] generation, failure, at in
            guard let self, kind == self.activeKind, generation == self.currentGeneration else { return }
            self.callbacks.onNetworkError?(generation, failure, at)
        }
        engineCallbacks.onPrefetchFailed = { [weak self] token, error, at in
            guard let self, kind == self.activeKind else { return }
            self.callbacks.onPrefetchFailed?(token, error, at)
        }
        engineCallbacks.onAudioSessionInterrupted = { [weak self] at in
            guard let self, kind == self.activeKind else { return }
            self.callbacks.onAudioSessionInterrupted?(at)
        }
        engineCallbacks.onFallbackToStandard = { [weak self] generation, reason, at in
            guard kind == .sampleBuffer else { return }
            self?.handleFallbackFromCustomEngine(generation: generation, reason: reason, at: at)
        }
        engineCallbacks.onStretchSummary = { [weak self] summary, at in
            self?.callbacks.onStretchSummary?(summary, at)
        }
        engineCallbacks.onLog = { [weak self] what, at, details in
            self?.callbacks.onLog?(what, at, details)
        }
        engine.callbacks = engineCallbacks
    }

    private func handleFallbackFromCustomEngine(
        generation: Int,
        reason: PlaybackEngineFallbackReason,
        at date: Date
    ) {
        guard activeKind == .sampleBuffer,
              generation == currentGeneration,
              !fallbackLockedForLoad,
              let source = activeSource else {
            return
        }
        fallbackLockedForLoad = true
        let exactPosition = resolvedPosition(explicit: nil)
        let shouldResume = playbackIntentProvider?() ?? isPlaybackIntended
        onFallbackLogged?(Self.fallbackLogDetails(reason: reason, source: source), date)
        if let summary = customEngine?.takeStretchSummary(at: date) {
            stretchStats.merge(summary)
        }
        stretchStats.recordFallback()
        customEngine?.pause()
        customEngine?.unload()
        handoff(
            from: .sampleBuffer, to: .standard, source: source, position: exactPosition,
            resume: shouldResume, effects: effects, fallback: reason, at: date
        )
    }
}
