import AVFoundation
import Foundation

/// Which native audio playback engine is driving the currently loaded episode.
enum PlaybackEngineKind: Equatable, Sendable {
    /// Apple's `AVQueuePlayer` path (default when Smart Speed is off, and automatic fallback).
    case standard
    /// Custom sample-buffer streaming PCM engine (used when Smart Speed is on and supported).
    case sampleBuffer

    /// Sanitized word for the playback log.
    var logWord: StaticString {
        switch self {
        case .standard: return "standard"
        case .sampleBuffer: return "sample-buffer"
        }
    }
}

/// Sanitized reason why the custom playback engine fell back to the standard engine for a load.
///
/// Never holds URLs, file paths, headers, or arbitrary strings so it is safe to record directly in the playback log.
enum PlaybackEngineFallbackReason: Equatable, Sendable {
    case hlsStream
    case unsupportedFormat
    case nonOptimizedContainer
    case unsupportedRangeSeek
    case decoderFailure

    var logWord: StaticString {
        switch self {
        case .hlsStream: return "hls"
        case .unsupportedFormat: return "unsupported-format"
        case .nonOptimizedContainer: return "non-optimized-container"
        case .unsupportedRangeSeek: return "unsupported-range-seek"
        case .decoderFailure: return "decoder-failure"
        }
    }
}

/// Transport state reported by a playback engine.
enum PlaybackEngineTransportStatus: Equatable, Sendable {
    case paused
    case waiting
    case playing
}

/// A single episode source loaded into a playback engine (either a remote stream URL or a local stored copy).
struct PlaybackEngineSource: Equatable, Sendable {
    let url: URL
    let isCopy: Bool

    /// Sanitized source word for the playback log.
    var fromWord: StaticString { isCopy ? "stored" : "stream" }
}

/// Live audio effect flags applied to playback.
struct PlaybackEngineEffects: Equatable, Sendable {
    var voiceBoost: Bool = false
    var smartSpeed: Bool = false

    var hasAnyEffect: Bool { voiceBoost || smartSpeed }
}

/// Capabilities and initial positioning reported when a loaded source becomes ready to play.
struct PlaybackEngineReadyInfo: Equatable, Sendable {
    let duration: Double?
    let canPlayFastForward: Bool
    let canPlaySlowForward: Bool
    /// True when the engine opened/positioned the media directly at the requested start position, so
    /// the queue player does not need an extra post-ready seek before starting playback.
    let isPositionedAtStart: Bool

    init(
        duration: Double? = nil,
        canPlayFastForward: Bool = true,
        canPlaySlowForward: Bool = true,
        isPositionedAtStart: Bool = false
    ) {
        self.duration = duration
        self.canPlayFastForward = canPlayFastForward
        self.canPlaySlowForward = canPlaySlowForward
        self.isPositionedAtStart = isPositionedAtStart
    }
}

/// Result of promoting an engine-prefetched next episode into the active load.
struct PlaybackEnginePromotedPrefetch: Equatable, Sendable {
    let isReady: Bool
    let readyInfo: PlaybackEngineReadyInfo?
}

/// Concise sanitized summary emitted by an engine when a stretch of playing ends (pause, end, replace, or stop).
struct PlaybackEngineStretchSummary: Equatable {
    let engine: PlaybackEngineKind
    let trimmedSeconds: Double
    let cuts: Int
    let underruns: Int
    let autoFlushes: Int
    let fallbacks: Int
    private let legacyDetails: LogDetails?

    init(
        engine: PlaybackEngineKind,
        trimmedSeconds: Double,
        cuts: Int,
        underruns: Int = 0,
        autoFlushes: Int = 0,
        fallbacks: Int = 0
    ) {
        self.engine = engine
        self.trimmedSeconds = trimmedSeconds
        self.cuts = cuts
        self.underruns = underruns
        self.autoFlushes = autoFlushes
        self.fallbacks = fallbacks
        self.legacyDetails = nil
    }

    init(engine: PlaybackEngineKind, legacyDetails: LogDetails) {
        self.engine = engine
        self.trimmedSeconds = 0
        self.cuts = 0
        self.underruns = 0
        self.autoFlushes = 0
        self.fallbacks = 0
        self.legacyDetails = legacyDetails
    }

    var logDetails: LogDetails {
        if let legacyDetails { return legacyDetails }
        var details: LogDetails = [
            "engine": .word(engine.logWord),
            "trimmed": .number(trimmedSeconds),
            "cuts": .whole(cuts),
            "underruns": .whole(underruns),
            "autoFlushes": .whole(autoFlushes)
        ]
        if fallbacks > 0 {
            details.add("fallbacks", .whole(fallbacks))
        }
        return details
    }

    static func == (lhs: PlaybackEngineStretchSummary, rhs: PlaybackEngineStretchSummary) -> Bool {
        lhs.engine == rhs.engine
            && lhs.trimmedSeconds == rhs.trimmedSeconds
            && lhs.cuts == rhs.cuts
            && lhs.underruns == rhs.underruns
            && lhs.autoFlushes == rhs.autoFlushes
            && lhs.fallbacks == rhs.fallbacks
            && lhs.legacyDetails?.text == rhs.legacyDetails?.text
    }
}

/// Main-actor lifecycle callbacks emitted by a `PlaybackEngine` to its owner (`DualEngineCoordinator` / `QueuePlayer`).
@MainActor
struct PlaybackEngineCallbacks {
    var onReady: (@MainActor (_ generation: Int, _ info: PlaybackEngineReadyInfo, _ at: Date) -> Void)?
    var onDurationChanged: (@MainActor (_ generation: Int, _ duration: Double) -> Void)?
    /// Emitted when transport status or out-of-audio waiting reason changes.
    /// `pausedItself` is true when the underlying transport paused without an explicit `pause()`/`unload()`.
    var onStatusChanged: (@MainActor (
        _ generation: Int,
        _ status: PlaybackEngineTransportStatus,
        _ isOutOfAudio: Bool,
        _ pausedItself: Bool,
        _ at: Date
    ) -> Void)?
    var onPeriodicPosition: (@MainActor (_ generation: Int, _ seconds: Double) -> Void)?
    var onEnded: (@MainActor (_ generation: Int, _ at: Date) -> Void)?
    var onFailed: (@MainActor (_ generation: Int, _ error: Error?, _ at: Date) -> Void)?
    var onStalled: (@MainActor (_ generation: Int, _ at: Date) -> Void)?
    var onNetworkError: (@MainActor (_ generation: Int, _ failure: Failure, _ at: Date) -> Void)?
    var onPrefetchFailed: (@MainActor (_ token: Int, _ error: Error?, _ at: Date) -> Void)?
    var onAudioSessionInterrupted: (@MainActor (_ at: Date) -> Void)?
    var onFallbackToStandard: (@MainActor (_ generation: Int, _ reason: PlaybackEngineFallbackReason, _ at: Date) -> Void)?
    var onStretchSummary: (@MainActor (_ summary: PlaybackEngineStretchSummary, _ at: Date) -> Void)?
    var onLog: (@MainActor (_ what: StaticString, _ at: Date, _ details: LogDetails) -> Void)?

    init() {}
}

/// Thin main-actor single-item audio transport interface owned by `QueuePlayer` via `DualEngineCoordinator`.
///
/// Compiles on both macOS (`AppTests`) and iOS (`App`) with zero `UIKit`, `Capacitor`, or `AVAudioSession` imports.
/// Higher-level orchestration (upcoming queue, `Place`, `Recovery`, `Interruptions`, `PlaybackEvents`,
/// Lock Screen, Listening changes, background task assertions) remains in `QueuePlayer`.
@MainActor
protocol PlaybackEngine: AnyObject {
    var kind: PlaybackEngineKind { get }
    var callbacks: PlaybackEngineCallbacks { get set }

    /// Exact current media position in seconds, or `.nan` if nothing is loaded.
    var currentTime: Double { get }
    /// Known media duration in seconds, or `nil` if unknown or indefinite.
    var duration: Double? { get }
    /// Seconds of audio buffered ahead of the current playhead, or `nil` if unknown.
    var bufferedSeconds: Double? { get }

    var transportStatus: PlaybackEngineTransportStatus { get }
    /// True while waiting specifically due to running out of audio (buffer underrun/stall).
    var isOutOfAudio: Bool { get }
    /// True once the currently loaded item has become ready to play.
    var isReady: Bool { get }
    /// True while the engine holds an active loaded item/source.
    var hasLoadedMedia: Bool { get }
    /// True when the currently loaded item is in a failed state.
    var hasFailedLoad: Bool { get }
    /// True when the underlying transport rate is non-zero.
    var isRateNonZero: Bool { get }

    /// Asset for asynchronous embedded-chapter reading once ready (`nil` when unloaded or in fakes).
    var chapterAsset: AVAsset? { get }
    /// URL currently loaded by this engine, if any.
    var loadedURL: URL? { get }

    /// Loads `source` starting at `position` seconds for the given monotonic `generation`.
    func load(source: PlaybackEngineSource, at position: Double, generation: Int)
    /// Begins or resumes playback at `baseSpeed`.
    func play(atRate baseSpeed: Float)
    /// Pauses playback while keeping the current source loaded.
    func pause()
    /// Seeks to `seconds` on the episode timeline, invoking `completion` on the main actor when finished.
    func seek(to seconds: Double, completion: @escaping @MainActor (Bool) -> Void)
    /// Sets the listener's base playback speed (`0.5...3.0`).
    func setBaseSpeed(_ baseSpeed: Float)
    /// Updates live audio effect flags (`voiceBoost`, `smartSpeed`).
    func setAudioEffects(_ effects: PlaybackEngineEffects)
    /// Pauses and invalidates in-flight per-item work when replacing the loaded episode while keeping any
    /// engine-prefetched next item available for immediate promotion.
    func prepareForReplacement()
    /// Stops playback and releases the loaded item/source and any prefetched item.
    func unload()
    /// Rebuilds underlying Apple audio objects after iOS media services reset.
    func resetAfterMediaServicesReset()

    /// Takes and resets the engine's stretch summary when a stretch of playing ends.
    func takeStretchSummary(at date: Date) -> PlaybackEngineStretchSummary?

    // Optional next-episode prefetching (implemented by `AVQueuePlaybackEngine`; no-op by default).
    func prefetchNext(source: PlaybackEngineSource, at position: Double, token: Int) -> Bool
    func clearPrefetchedNext()
    func promotePrefetchedNext(token: Int, generation: Int) -> PlaybackEnginePromotedPrefetch?
}

extension PlaybackEngine {
    var chapterAsset: AVAsset? { nil }
    var loadedURL: URL? { nil }
    func prepareForReplacement() { pause() }
    func takeStretchSummary(at date: Date) -> PlaybackEngineStretchSummary? { nil }
    func prefetchNext(source: PlaybackEngineSource, at position: Double, token: Int) -> Bool { false }
    func clearPrefetchedNext() {}
    func promotePrefetchedNext(token: Int, generation: Int) -> PlaybackEnginePromotedPrefetch? { nil }
}
