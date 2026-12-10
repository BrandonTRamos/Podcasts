import Accelerate
import AVFoundation
import CoreAudioTypes
import Foundation

/// A Smart Speed silence/speech state transition emitted by `AudioProcessingTap` for a specific file generation.
///
/// The tap sees audio before it is heard, so a transition carries the media time at which it takes effect.
struct SmartSpeedTransition: Equatable, Sendable {
    let generation: Int
    let isBoosted: Bool
    /// Seconds on the item's timeline at which the transition takes effect: `silenceDebounceSeconds` into
    /// a silence confirmed long enough (`silenceConfirmSeconds`) when entering boost, or the start of the
    /// buffer in which speech returned when leaving it. `nil` means the time is unknown and the transition
    /// applies at once.
    let mediaTime: Double?

    init(generation: Int, isBoosted: Bool, mediaTime: Double? = nil) {
        self.generation = generation
        self.isBoosted = isBoosted
        self.mediaTime = mediaTime
    }
}

/// Pure Swift Smart Speed loudness analyzer and silence/speech state machine.
///
/// Compiles on both macOS (`AppTests`) and iOS (`App`) with zero UIKit, Capacitor,
/// or `AVAudioSession` imports. All per-buffer operations run with zero heap allocations
/// so they are safe on Core Audio's real-time `MTAudioProcessingTap` render thread.
struct SmartSpeedController {
    /// Silence entry threshold in dBFS (strictly below this counts as silence).
    static let silenceThresholdDb: Double = -40.0
    /// Speech exit threshold in dBFS (strictly above this snaps immediately back to base speed).
    static let speechThresholdDb: Double = -35.0
    /// How far into a silence a boost starts (220 ms). The silence must last `silenceConfirmSeconds` to be boosted.
    static let silenceDebounceSeconds: Double = 0.220
    /// Re-entry cooldown enforced after speech returns (150 ms) to suppress chatter on breathy speech.
    static let cooldownSeconds: Double = 0.150
    /// Boost multiplier applied to the listener's base speed during sustained silence.
    static let boostMultiplier: Float = 1.8
    /// The highest boosted rate, whatever the item's `canPlayFastForward` says: Apple promises 1x to 2x for every
    /// item (`docs/iphone/native-audio.md`, "Speed"), and going above it on each silence may cost more.
    static let maxBoostedSpeed: Float = 2.0
    /// A boost that raises the rate by less than this ratio is not worth two rate changes.
    static let minimumBoostRatio: Float = 1.25
    /// Real seconds before speech that a boost is left, so the rate change, and any gap it causes, falls in the
    /// silence. The main-queue hop and the rate change itself take time. With this and `minimumBoostWallSeconds`
    /// at 0.15 s, a boost applied late needed the tap 0.60 s of media ahead at 2x: exactly the least measured on the
    /// owner's iPhone (0.60 to 1.03 s, build 33.1), so a longer listen would have refused boosts. 0.10 needs 0.40.
    static let unboostLeadWallSeconds: Double = 0.10
    /// The shortest boost, in real seconds, worth two rate changes.
    static let minimumBoostWallSeconds: Double = 0.10

    /// Tolerance to prevent IEEE-754 addition drift from missing exact boundary durations (e.g. `11 * 0.020`).
    private static let timeEpsilon: Double = 1e-9
    /// Tolerance so that a ratio of exactly `minimumBoostRatio` counts, as `Float` rounding makes 2.0 / 1.6
    /// come out a little under 1.25.
    private static let ratioEpsilon: Float = 1e-4

    /// Whether Smart Speed is currently boosting through sustained silence.
    private(set) var isBoosted = false
    private var silenceDuration: Double = 0
    private var cooldownRemaining: Double = 0

    init() {}

    /// The boosted rate for `baseSpeed`: `baseSpeed * boostMultiplier`, at most `maxBoostedSpeed`. Returns
    /// `baseSpeed` unchanged when that is not at least `minimumBoostRatio` times it, as no boost is then made.
    static func boostedRate(baseSpeed: Float) -> Float {
        guard baseSpeed.isFinite, baseSpeed > 0 else { return baseSpeed }
        let boosted = min(baseSpeed * boostMultiplier, maxBoostedSpeed)
        guard boosted / baseSpeed + ratioEpsilon >= minimumBoostRatio else { return baseSpeed }
        return boosted
    }

    /// Computes the desired playback rate given `baseSpeed` and whether boost is active.
    static func effectiveRate(baseSpeed: Float, isBoosted: Bool) -> Float {
        isBoosted ? boostedRate(baseSpeed: baseSpeed) : baseSpeed
    }

    /// How early "leave boost" is due, in seconds of media: `unboostLeadWallSeconds` played at the boosted rate.
    static func unboostLeadSeconds(baseSpeed: Float) -> Double {
        unboostLeadWallSeconds * Double(boostedRate(baseSpeed: baseSpeed))
    }

    /// The shortest boost, in seconds of media: `minimumBoostWallSeconds` played at the boosted rate.
    static func minimumBoostSpanSeconds(baseSpeed: Float) -> Double {
        minimumBoostWallSeconds * Double(boostedRate(baseSpeed: baseSpeed))
    }

    /// Continuous silence needed before entering boost, in seconds of media. The boost starts `silenceDebounceSeconds`
    /// into the silence, and is left `unboostLeadSeconds` before it ends, so a silence this long boosts for at least
    /// `minimumBoostSpanSeconds`. 0.62 s at 2x, 0.58 s at 1.8x.
    static func silenceConfirmSeconds(baseSpeed: Float) -> Double {
        silenceDebounceSeconds
            + unboostLeadSeconds(baseSpeed: baseSpeed)
            + minimumBoostSpanSeconds(baseSpeed: baseSpeed)
    }

    /// How long before the end of the last buffer processed a boost just entered takes effect: `silenceDebounceSeconds`
    /// into the silence. The tap reads ahead of the playhead, so the boost can still start there.
    var boostBackdateSeconds: Double {
        max(0, silenceDuration - Self.silenceDebounceSeconds)
    }

    /// Computes RMS amplitude in dBFS for a contiguous float sample buffer via `vDSP` with zero allocations.
    /// Returns `-.infinity` for digital silence or empty buffers, and `0.0` if non-finite samples appear.
    static func rmsDb(samples: UnsafeBufferPointer<Float>) -> Double {
        guard let base = samples.baseAddress, !samples.isEmpty else { return -.infinity }
        var rms: Float = 0
        vDSP_rmsqv(base, 1, &rms, vDSP_Length(samples.count))
        guard rms.isFinite else { return 0.0 }
        guard rms > 0 else { return -.infinity }
        return 20.0 * log10(Double(rms))
    }

    /// Computes combined RMS amplitude in dBFS across all valid float PCM buffers in `bufferList` via `vDSP`
    /// with zero heap allocations. Returns `-.infinity` for digital silence or empty input, and `0.0` if
    /// non-finite samples appear so corrupt buffers never mistakenly trigger silence boost.
    static func rmsDb(bufferList: UnsafeMutablePointer<AudioBufferList>, frameCount: UInt32) -> Double {
        guard frameCount > 0 else { return -.infinity }
        let buffers = UnsafeMutableAudioBufferListPointer(bufferList)
        let frames = Int(frameCount)
        let floatSize = MemoryLayout<Float>.size
        var sumOfSquares: Double = 0
        var validChannels = 0

        for i in 0..<buffers.count {
            let buffer = buffers[i]
            let sampleCount = frames * Int(max(buffer.mNumberChannels, 1))
            let requiredBytes = sampleCount * floatSize
            guard let raw = buffer.mData, Int(buffer.mDataByteSize) >= requiredBytes else { continue }
            let ptr = raw.assumingMemoryBound(to: Float.self)
            var channelRms: Float = 0
            vDSP_rmsqv(ptr, 1, &channelRms, vDSP_Length(sampleCount))
            guard channelRms.isFinite else { return 0.0 }
            sumOfSquares += Double(channelRms) * Double(channelRms)
            validChannels += 1
        }

        guard validChannels > 0 else { return -.infinity }
        let combinedRms = sqrt(sumOfSquares / Double(validChannels))
        guard combinedRms > 0 else { return -.infinity }
        return 20.0 * log10(combinedRms)
    }

    /// Advances the silence/speech state machine by one audio buffer of `duration` seconds at `dbfs`.
    /// Enters boost only after `silenceConfirmSeconds(baseSpeed:)` of continuous silence.
    /// Returns the new `isBoosted` state ONLY when it transitions; returns `nil` when unchanged.
    mutating func process(dbfs: Double, duration: Double, baseSpeed: Float) -> Bool? {
        guard duration.isFinite, duration > 0 else { return nil }

        let isSpeech = dbfs.isNaN || dbfs > Self.speechThresholdDb
        let isSilent = !dbfs.isNaN && dbfs < Self.silenceThresholdDb

        if isBoosted {
            if isSpeech {
                isBoosted = false
                silenceDuration = 0
                cooldownRemaining = Self.cooldownSeconds
                return false
            }
            return nil
        }

        if isSilent {
            var effectiveSilence = duration
            if cooldownRemaining > 0 {
                if effectiveSilence <= cooldownRemaining + Self.timeEpsilon {
                    cooldownRemaining = max(0, cooldownRemaining - effectiveSilence)
                    if cooldownRemaining <= Self.timeEpsilon { cooldownRemaining = 0 }
                    silenceDuration = 0
                    return nil
                }
                effectiveSilence -= cooldownRemaining
                cooldownRemaining = 0
            }
            silenceDuration += effectiveSilence
            if silenceDuration + Self.timeEpsilon >= Self.silenceConfirmSeconds(baseSpeed: baseSpeed) {
                isBoosted = true
                return true
            }
            return nil
        }

        // Speech or hysteresis band while not boosted: break consecutive silence and let cooldown expire.
        silenceDuration = 0
        if cooldownRemaining > 0 {
            cooldownRemaining = max(0, cooldownRemaining - duration)
            if cooldownRemaining <= Self.timeEpsilon { cooldownRemaining = 0 }
        }
        return nil
    }

    /// Measures RMS amplitude of `bufferList` via `vDSP` and advances the silence/speech state machine.
    /// Returns the new `isBoosted` state ONLY when it transitions; returns `nil` when unchanged.
    mutating func process(
        bufferList: UnsafeMutablePointer<AudioBufferList>,
        frameCount: UInt32,
        sampleRate: Double,
        baseSpeed: Float
    ) -> Bool? {
        guard frameCount > 0, sampleRate.isFinite, sampleRate > 0 else { return nil }
        let dbfs = Self.rmsDb(bufferList: bufferList, frameCount: frameCount)
        let duration = Double(frameCount) / sampleRate
        return process(dbfs: dbfs, duration: duration, baseSpeed: baseSpeed)
    }

    /// Advances the state machine and returns the new `isBoosted` state ONLY when the desired
    /// effective playback rate actually changes; returns `nil` when unchanged (including when
    /// no boost is worth making at `baseSpeed`).
    mutating func processTransition(dbfs: Double, duration: Double, baseSpeed: Float) -> Bool? {
        let previousRate = targetRate(baseSpeed: baseSpeed)
        guard let nextBoosted = process(dbfs: dbfs, duration: duration, baseSpeed: baseSpeed) else { return nil }
        let nextRate = targetRate(baseSpeed: baseSpeed)
        return nextRate != previousRate ? nextBoosted : nil
    }

    /// Measures RMS amplitude of `bufferList` via `vDSP`, advances the silence/speech state machine,
    /// and returns the new `isBoosted` state ONLY when the desired effective playback rate actually changes.
    /// Returns `nil` when unchanged, including when no boost is worth making at `baseSpeed`.
    mutating func processTransition(
        bufferList: UnsafeMutablePointer<AudioBufferList>,
        frameCount: UInt32,
        sampleRate: Double,
        baseSpeed: Float
    ) -> Bool? {
        guard frameCount > 0, sampleRate.isFinite, sampleRate > 0 else { return nil }
        let dbfs = Self.rmsDb(bufferList: bufferList, frameCount: frameCount)
        let duration = Double(frameCount) / sampleRate
        return processTransition(dbfs: dbfs, duration: duration, baseSpeed: baseSpeed)
    }

    /// Returns the current target playback rate for `baseSpeed`.
    func targetRate(baseSpeed: Float) -> Float {
        Self.effectiveRate(baseSpeed: baseSpeed, isBoosted: isBoosted)
    }

    /// Immediately clears boosted state, silence debounce accumulator, and post-speech cooldown.
    mutating func reset() {
        isBoosted = false
        silenceDuration = 0
        cooldownRemaining = 0
    }

    /// Takes `isBoosted` as given, and clears the silence debounce accumulator and post-speech cooldown.
    ///
    /// Used on an audio discontinuity (`kMTAudioProcessingTapFlag_StartOfStream`), and when the tap is prepared
    /// again. The tap may then read from nearer the playhead, where the state it had read ahead to need not hold:
    /// the player's own state does. Silence there keeps a boost, and speech there ends it through the normal state
    /// machine. On the owner's iPhone a `player.rate` change did not cause a discontinuity.
    mutating func adopt(isBoosted: Bool) {
        self.isBoosted = isBoosted
        silenceDuration = 0
        cooldownRemaining = 0
    }
}

/// Pure Swift decision policy for applying Smart Speed rate transitions, restoring the base rate on
/// reset, and Lock Screen rate reporting in `QueuePlayer`.
///
/// Compiles on both macOS (`AppTests`) and iOS (`App`) so every guard branch is unit tested.
enum SmartSpeedRatePolicy {
    /// Seconds of a stream that must be loaded past the playhead before a boost. A higher rate on a stream with
    /// little loaded can make the player wait for more, which is heard as the audio cutting out.
    static let minimumBufferedSeconds: Double = 10

    /// Snapshot of `QueuePlayer`'s state needed to decide whether and how to apply a Smart Speed transition.
    struct Context: Equatable, Sendable {
        let currentGeneration: Int
        let hasCurrentItem: Bool
        let smartSpeedEnabled: Bool
        let isWanted: Bool
        let isTold: Bool
        let status: PlaybackStatus
        let currentRate: Float
        let baseSpeed: Float
        /// How far past the playhead the tap has analysed, in seconds; not a number if unknown.
        let lookAheadSeconds: Double
        /// How much is loaded past the playhead, in seconds: `infinity` for a stored copy.
        let bufferedSeconds: Double
        let isMoving: Bool
        let isInterrupted: Bool
    }

    /// Why an "enter boost" that could otherwise be applied was not, for the log (`SmartSpeedStats`).
    enum Refusal: Equatable, Sendable {
        /// The tap had not analysed far enough past the playhead (the un-boost lead plus the shortest boost) for the
        /// boost to last the shortest span and still be left in time.
        case lookAhead
        /// A stream had less than `minimumBufferedSeconds` loaded.
        case buffer
    }

    /// Result of evaluating a `SmartSpeedTransition` against the current playback state.
    struct Decision: Equatable, Sendable {
        /// Updated `isSmartSpeedBoosted` value (`nil` leaves it unchanged).
        let nextBoosted: Bool?
        /// Rate to assign to `player.rate` (`nil` leaves `player.rate` untouched).
        let rateToApply: Float?
        /// Set when a boost was refused for look-ahead or buffer only.
        let refused: Refusal?
        /// Whether `rateToApply` is applied with `playImmediately(atRate:)` rather than by setting `player.rate`: only
        /// while the player really plays (`status == .playing`), so that a player out of audio is never made to play.
        /// Setting `player.rate` while playing may let the player stop to judge its buffering again: not documented,
        /// but the gap heard at pauses was gone by ear once this was used.
        let playsImmediately: Bool

        init(nextBoosted: Bool?, rateToApply: Float?, refused: Refusal? = nil, playsImmediately: Bool = false) {
            self.nextBoosted = nextBoosted
            self.rateToApply = rateToApply
            self.refused = refused
            self.playsImmediately = playsImmediately
        }
    }

    /// Evaluates a Smart Speed transition dispatched from `AudioProcessingTap`.
    ///
    /// - Entering boost (`isBoosted == true`) applies only during active, uninterrupted, non-seeking
    ///   playback (`smartSpeedEnabled && isWanted && isTold && status == .playing && currentRate != 0
    ///   && !isMoving && !isInterrupted`), only when `boostedRate > baseSpeed`, only when the tap has
    ///   analysed at least the un-boost lead plus the shortest boost past the playhead, and only when at least
    ///   `minimumBufferedSeconds` are loaded.
    /// - Leaving boost (`isBoosted == false`, speech snap-back) always clears `isSmartSpeedBoosted`
    ///   for a matching generation and restores `baseSpeed` whenever `isTold && currentRate != 0
    ///   && !isInterrupted` (even if `status` was momentarily `.waiting`), never setting a non-zero
    ///   rate on a paused, stopped, or interrupted player.
    /// - A rate is applied immediately (`playsImmediately`) only while `status == .playing`, which
    ///   entering boost always requires.
    static func decide(transition: SmartSpeedTransition, context: Context) -> Decision {
        guard transition.generation == context.currentGeneration, context.hasCurrentItem else {
            return Decision(nextBoosted: nil, rateToApply: nil)
        }

        if transition.isBoosted {
            guard context.smartSpeedEnabled,
                  context.isWanted,
                  context.isTold,
                  context.status == .playing,
                  context.currentRate != 0,
                  !context.isMoving,
                  !context.isInterrupted else {
                return Decision(nextBoosted: nil, rateToApply: nil)
            }
            let boostedRate = SmartSpeedController.boostedRate(baseSpeed: context.baseSpeed)
            guard boostedRate > context.baseSpeed else {
                return Decision(nextBoosted: nil, rateToApply: nil)
            }
            // Applied late, at once as reported, an "enter" is known silent only up to how far the tap has analysed.
            // That must be past the playhead by the lead plus the shortest boost, for the boost to last that long
            // and still be left before the speech. One applied on time is covered by the tap's confirm time, and
            // the tap is then at least that far ahead anyway.
            let needed = SmartSpeedController.unboostLeadSeconds(baseSpeed: context.baseSpeed)
                + SmartSpeedController.minimumBoostSpanSeconds(baseSpeed: context.baseSpeed)
            guard context.lookAheadSeconds >= needed else {
                return Decision(nextBoosted: nil, rateToApply: nil, refused: .lookAhead)
            }
            guard context.bufferedSeconds >= minimumBufferedSeconds else {
                return Decision(nextBoosted: nil, rateToApply: nil, refused: .buffer)
            }
            let rateToApply = context.currentRate != boostedRate ? boostedRate : nil
            return Decision(
                nextBoosted: true,
                rateToApply: rateToApply,
                playsImmediately: rateToApply != nil && context.status == .playing
            )
        }

        let shouldRestoreRate = context.isTold && context.currentRate != 0 && !context.isInterrupted
        let rateToApply = (shouldRestoreRate && context.currentRate != context.baseSpeed)
            ? context.baseSpeed
            : nil
        return Decision(
            nextBoosted: false,
            rateToApply: rateToApply,
            playsImmediately: rateToApply != nil && context.status == .playing
        )
    }

    /// Playback rate to restore when resetting Smart Speed to the listener's base speed, or `nil`
    /// when `player.rate` must not be modified (never sets a non-zero rate when paused/stopped/interrupted).
    static func rateOnReset(
        wasBoosted: Bool,
        isTold: Bool,
        currentRate: Float,
        baseSpeed: Float,
        isInterrupted: Bool
    ) -> Float? {
        guard wasBoosted, isTold, currentRate != 0, !isInterrupted, currentRate != baseSpeed else {
            return nil
        }
        return baseSpeed
    }

    /// Playback rate reported to the Lock Screen (`MPNowPlayingInfoCenter`): always the listener's
    /// base `speed` while playing (never a temporary Smart Speed boost), and `0` otherwise.
    static func lockScreenRate(status: PlaybackStatus, baseSpeed: Float) -> Double {
        status == .playing ? Double(baseSpeed) : 0
    }
}
