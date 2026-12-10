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
    /// Seconds on the item's timeline at which the transition takes effect: the end of the buffer that
    /// completed the silence debounce when entering boost, or the start of the buffer in which speech
    /// returned when leaving it. `nil` means the time is unknown and the transition applies at once.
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
    /// Sustained silence duration required before entering boost (220 ms).
    static let silenceDebounceSeconds: Double = 0.220
    /// Re-entry cooldown enforced after speech returns (150 ms) to suppress chatter on breathy speech.
    static let cooldownSeconds: Double = 0.150
    /// Boost multiplier applied to the listener's base speed during sustained silence.
    static let boostMultiplier: Float = 1.8
    /// Maximum playback speed when the item supports fast-forward (`canPlayFastForward == true`).
    static let standardMaxSpeed: Float = 3.0
    /// Maximum playback speed when the item does not support fast-forward (`canPlayFastForward == false`).
    static let restrictedMaxSpeed: Float = 2.0

    /// Tolerance to prevent IEEE-754 addition drift from missing exact boundary durations (e.g. `11 * 0.020`).
    private static let timeEpsilon: Double = 1e-9

    /// Whether Smart Speed is currently boosting through sustained silence.
    private(set) var isBoosted = false
    private var silenceDuration: Double = 0
    private var cooldownRemaining: Double = 0

    init() {}

    /// Maximum allowed playback speed for an item based on its AVFoundation fast-forward capability.
    static func maxAllowedSpeed(canPlayFastForward: Bool) -> Float {
        canPlayFastForward ? standardMaxSpeed : restrictedMaxSpeed
    }

    /// Computes the boosted rate for `baseSpeed`, clamped to `maxAllowedSpeed`.
    /// If `baseSpeed` is already at or above `maxAllowedSpeed`, returns `baseSpeed` unchanged.
    static func boostedRate(baseSpeed: Float, maxAllowedSpeed: Float) -> Float {
        guard baseSpeed.isFinite, baseSpeed > 0, maxAllowedSpeed.isFinite, maxAllowedSpeed > 0 else {
            return baseSpeed
        }
        guard baseSpeed < maxAllowedSpeed else {
            return baseSpeed
        }
        return min(baseSpeed * boostMultiplier, maxAllowedSpeed)
    }

    /// Computes the desired playback rate given `baseSpeed`, whether boost is active, and `maxAllowedSpeed`.
    static func effectiveRate(baseSpeed: Float, isBoosted: Bool, maxAllowedSpeed: Float) -> Float {
        isBoosted ? boostedRate(baseSpeed: baseSpeed, maxAllowedSpeed: maxAllowedSpeed) : baseSpeed
    }

    /// Computes the desired playback rate given `baseSpeed`, whether boost is active, and `canPlayFastForward`.
    static func effectiveRate(baseSpeed: Float, isBoosted: Bool, canPlayFastForward: Bool) -> Float {
        effectiveRate(
            baseSpeed: baseSpeed,
            isBoosted: isBoosted,
            maxAllowedSpeed: maxAllowedSpeed(canPlayFastForward: canPlayFastForward)
        )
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
    /// Returns the new `isBoosted` state ONLY when it transitions; returns `nil` when unchanged.
    mutating func process(dbfs: Double, duration: Double) -> Bool? {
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
            if silenceDuration + Self.timeEpsilon >= Self.silenceDebounceSeconds {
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
        sampleRate: Double
    ) -> Bool? {
        guard frameCount > 0, sampleRate.isFinite, sampleRate > 0 else { return nil }
        let dbfs = Self.rmsDb(bufferList: bufferList, frameCount: frameCount)
        let duration = Double(frameCount) / sampleRate
        return process(dbfs: dbfs, duration: duration)
    }

    /// Advances the state machine and returns the new `isBoosted` state ONLY when the desired
    /// effective playback rate actually changes; returns `nil` when unchanged (including when
    /// `baseSpeed >= maxAllowedSpeed`).
    mutating func processTransition(
        dbfs: Double,
        duration: Double,
        baseSpeed: Float,
        maxAllowedSpeed: Float
    ) -> Bool? {
        let previousRate = targetRate(baseSpeed: baseSpeed, maxAllowedSpeed: maxAllowedSpeed)
        guard let nextBoosted = process(dbfs: dbfs, duration: duration) else { return nil }
        let nextRate = targetRate(baseSpeed: baseSpeed, maxAllowedSpeed: maxAllowedSpeed)
        return nextRate != previousRate ? nextBoosted : nil
    }

    /// Measures RMS amplitude of `bufferList` via `vDSP`, advances the silence/speech state machine,
    /// and returns the new `isBoosted` state ONLY when the desired effective playback rate actually changes.
    /// Returns `nil` when unchanged, including when `baseSpeed >= maxAllowedSpeed`.
    mutating func processTransition(
        bufferList: UnsafeMutablePointer<AudioBufferList>,
        frameCount: UInt32,
        sampleRate: Double,
        baseSpeed: Float,
        maxAllowedSpeed: Float
    ) -> Bool? {
        guard frameCount > 0, sampleRate.isFinite, sampleRate > 0 else { return nil }
        let dbfs = Self.rmsDb(bufferList: bufferList, frameCount: frameCount)
        let duration = Double(frameCount) / sampleRate
        return processTransition(
            dbfs: dbfs,
            duration: duration,
            baseSpeed: baseSpeed,
            maxAllowedSpeed: maxAllowedSpeed
        )
    }

    /// Advances the state machine and returns the new effective playback rate ONLY when the desired
    /// effective rate actually changes; returns `nil` if unchanged (including when `baseSpeed >= maxAllowedSpeed`).
    mutating func process(
        dbfs: Double,
        duration: Double,
        baseSpeed: Float,
        maxAllowedSpeed: Float
    ) -> Float? {
        guard processTransition(
            dbfs: dbfs,
            duration: duration,
            baseSpeed: baseSpeed,
            maxAllowedSpeed: maxAllowedSpeed
        ) != nil else { return nil }
        return targetRate(baseSpeed: baseSpeed, maxAllowedSpeed: maxAllowedSpeed)
    }

    /// Returns the current target playback rate for `baseSpeed` and `maxAllowedSpeed`.
    func targetRate(baseSpeed: Float, maxAllowedSpeed: Float) -> Float {
        Self.effectiveRate(baseSpeed: baseSpeed, isBoosted: isBoosted, maxAllowedSpeed: maxAllowedSpeed)
    }

    /// Immediately clears boosted state, silence debounce accumulator, and post-speech cooldown.
    mutating func reset() {
        isBoosted = false
        silenceDuration = 0
        cooldownRemaining = 0
    }

    /// Clears the silence debounce accumulator and post-speech cooldown but keeps `isBoosted`.
    ///
    /// Used on an audio discontinuity (`kMTAudioProcessingTapFlag_StartOfStream`), such as the one a
    /// `player.rate` change causes: the tap re-reads from the playhead, and if that is still silence the
    /// boost holds, while speech there ends it through the normal state machine.
    mutating func resetDebounce() {
        silenceDuration = 0
        cooldownRemaining = 0
    }
}

/// Pure Swift decision policy for applying Smart Speed rate transitions, restoring the base rate on
/// reset, and Lock Screen rate reporting in `QueuePlayer`.
///
/// Compiles on both macOS (`AppTests`) and iOS (`App`) so every guard branch is unit tested.
enum SmartSpeedRatePolicy {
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
        let canPlayFastForward: Bool
        let isMoving: Bool
        let isInterrupted: Bool
    }

    /// Result of evaluating a `SmartSpeedTransition` against the current playback state.
    struct Decision: Equatable, Sendable {
        /// Updated `isSmartSpeedBoosted` value (`nil` leaves it unchanged).
        let nextBoosted: Bool?
        /// Rate to assign to `player.rate` (`nil` leaves `player.rate` untouched).
        let rateToApply: Float?
    }

    /// Evaluates a Smart Speed transition dispatched from `AudioProcessingTap`.
    ///
    /// - Entering boost (`isBoosted == true`) applies only during active, uninterrupted, non-seeking
    ///   playback (`smartSpeedEnabled && isWanted && isTold && status == .playing && currentRate != 0
    ///   && !isMoving && !isInterrupted`) and only when `boostedRate > baseSpeed`.
    /// - Leaving boost (`isBoosted == false`, speech snap-back) always clears `isSmartSpeedBoosted`
    ///   for a matching generation and restores `baseSpeed` whenever `isTold && currentRate != 0
    ///   && !isInterrupted` (even if `status` was momentarily `.waiting`), never setting a non-zero
    ///   rate on a paused, stopped, or interrupted player.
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
            let boostedRate = SmartSpeedController.effectiveRate(
                baseSpeed: context.baseSpeed,
                isBoosted: true,
                canPlayFastForward: context.canPlayFastForward
            )
            guard boostedRate > context.baseSpeed else {
                return Decision(nextBoosted: nil, rateToApply: nil)
            }
            let rateToApply = context.currentRate != boostedRate ? boostedRate : nil
            return Decision(nextBoosted: true, rateToApply: rateToApply)
        }

        let shouldRestoreRate = context.isTold && context.currentRate != 0 && !context.isInterrupted
        let rateToApply = (shouldRestoreRate && context.currentRate != context.baseSpeed)
            ? context.baseSpeed
            : nil
        return Decision(nextBoosted: false, rateToApply: rateToApply)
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
