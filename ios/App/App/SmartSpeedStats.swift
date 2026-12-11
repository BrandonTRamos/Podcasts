import Foundation

/// Accumulates Smart Speed activity over one stretch of playing and formats one concise,
/// strictly sanitized `smart speed` summary line when the stretch ends (on pause, episode end,
/// replace, or stop).
///
/// Pure Swift with zero `UIKit`, `Capacitor`, or `AVAudioSession` imports so it compiles in both
/// `App` and macOS `AppTests`. How to read the line is documented in `docs/iphone/native-audio.md`.
struct SmartSpeedStats: Equatable, Sendable {
    private var activeEngine: PlaybackEngineKind?
    private var trimmedSeconds: Double = 0
    private var cuts: Int = 0
    private var underruns: Int = 0
    private var autoFlushes: Int = 0
    private var fallbacks: Int = 0
    private var hasActivity: Bool = false

    init() {}

    /// Records that playback ran on `engine` during this stretch.
    mutating func recordPlayed(engine: PlaybackEngineKind) {
        activeEngine = engine
        hasActivity = true
    }

    /// Records trimmed silence frames and cut count emitted by `LookaheadSilenceTrimmer`.
    mutating func recordTrim(trimmedFrames: Int64, sampleRate: Double, cuts: Int) {
        guard trimmedFrames > 0 || cuts > 0 else { return }
        if trimmedFrames > 0, sampleRate.isFinite, sampleRate > 0 {
            trimmedSeconds += Double(trimmedFrames) / sampleRate
        }
        if cuts > 0 {
            self.cuts += cuts
        }
        if activeEngine == nil { activeEngine = .sampleBuffer }
        hasActivity = true
    }

    /// Records trimmed silence duration (in seconds) and cut count directly.
    mutating func recordTrim(seconds: Double, cuts: Int) {
        let validSeconds = (seconds.isFinite && seconds > 0) ? seconds : 0
        let validCuts = max(cuts, 0)
        guard validSeconds > 0 || validCuts > 0 else { return }
        trimmedSeconds += validSeconds
        self.cuts += validCuts
        if activeEngine == nil { activeEngine = .sampleBuffer }
        hasActivity = true
    }

    /// Records a buffer underrun while waiting for streamed audio.
    mutating func recordUnderrun() {
        underruns += 1
        if activeEngine == nil { activeEngine = .sampleBuffer }
        hasActivity = true
    }

    /// Records an automatic `AVSampleBufferAudioRenderer` flush.
    mutating func recordAutoFlush() {
        autoFlushes += 1
        if activeEngine == nil { activeEngine = .sampleBuffer }
        hasActivity = true
    }

    /// Records a fallback from the sample-buffer engine to the standard `AVQueuePlayer` engine.
    mutating func recordFallback() {
        fallbacks += 1
        activeEngine = .standard
        hasActivity = true
    }

    /// Merges an engine's stretch summary into this accumulator.
    mutating func merge(_ summary: PlaybackEngineStretchSummary) {
        if summary.trimmedSeconds.isFinite, summary.trimmedSeconds > 0 {
            trimmedSeconds += summary.trimmedSeconds
        }
        if summary.cuts > 0 { cuts += summary.cuts }
        if summary.underruns > 0 { underruns += summary.underruns }
        if summary.autoFlushes > 0 { autoFlushes += summary.autoFlushes }
        if summary.fallbacks > 0 { fallbacks += summary.fallbacks }
        if activeEngine == nil {
            activeEngine = summary.engine
        }
        hasActivity = true
    }

    /// Takes a snapshot of the stretch and resets all counters for the next stretch.
    /// Returns `nil` when Smart Speed had no activity or fallback during the stretch.
    mutating func takeSummary(defaultEngine: PlaybackEngineKind = .sampleBuffer) -> PlaybackEngineStretchSummary? {
        guard hasActivity else { return nil }
        let summary = PlaybackEngineStretchSummary(
            engine: activeEngine ?? defaultEngine,
            trimmedSeconds: trimmedSeconds,
            cuts: cuts,
            underruns: underruns,
            autoFlushes: autoFlushes,
            fallbacks: fallbacks
        )
        self = SmartSpeedStats()
        return summary
    }

    /// Takes the stretch summary formatted as strictly sanitized `LogDetails`, or `nil` when empty.
    mutating func take(defaultEngine: PlaybackEngineKind = .sampleBuffer) -> LogDetails? {
        takeSummary(defaultEngine: defaultEngine)?.logDetails
    }

    /// Formats a `PlaybackEngineStretchSummary` as strictly sanitized `LogDetails` for the
    /// `smart speed` playback log line (never holds URLs, file paths, headers, or arbitrary strings).
    static func logDetails(for summary: PlaybackEngineStretchSummary) -> LogDetails {
        let trimmed = (summary.trimmedSeconds.isFinite && summary.trimmedSeconds >= 0) ? summary.trimmedSeconds : 0
        return [
            "engine": .word(summary.engine.logWord),
            "trimmed": .number(trimmed),
            "cuts": .whole(max(summary.cuts, 0)),
            "underruns": .whole(max(summary.underruns, 0)),
            "flushes": .whole(max(summary.autoFlushes, 0)),
            "fallbacks": .whole(max(summary.fallbacks, 0))
        ]
    }
}
