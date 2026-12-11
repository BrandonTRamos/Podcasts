import Accelerate
import Foundation

/// Shared Smart Speed silence-detection thresholds, `vDSP` RMS measurement, and calm Lock Screen
/// rate helper used by `LookaheadSilenceTrimmer` and `QueuePlayer`.
///
/// Compiles on both macOS (`AppTests`) and iOS (`App`) with zero `UIKit`, `Capacitor`,
/// or `AVAudioSession` imports.
enum SmartSpeedController {
    /// Silence entry threshold in dBFS (strictly below this counts as silence).
    static let silenceThresholdDb: Double = -40.0
    /// Speech exit threshold in dBFS (strictly above this counts as speech; hysteresis in between).
    static let speechThresholdDb: Double = -35.0

    /// Computes combined RMS amplitude in dBFS across `count` frames starting at `offset` in every
    /// non-interleaved channel via `vDSP`.
    ///
    /// Returns `-.infinity` for digital silence or empty/invalid ranges, and `0.0` if any non-finite
    /// sample appears so corrupt buffers are never misclassified as silence.
    static func rmsDb(channels: [[Float]], offset: Int, count: Int) -> Double {
        guard count > 0, offset >= 0, !channels.isEmpty else { return -.infinity }
        var sumOfSquares = 0.0
        var validChannels = 0

        for ch in 0..<channels.count {
            guard offset + count <= channels[ch].count else { continue }
            let rms: Float = channels[ch].withUnsafeBufferPointer { buffer in
                guard let base = buffer.baseAddress else { return 0 }
                var value: Float = 0
                vDSP_rmsqv(base.advanced(by: offset), 1, &value, vDSP_Length(count))
                return value
            }
            guard rms.isFinite else { return 0.0 }
            sumOfSquares += Double(rms) * Double(rms)
            validChannels += 1
        }

        guard validChannels > 0 else { return -.infinity }
        let combined = sqrt(sumOfSquares / Double(validChannels))
        guard combined > 0 else { return -.infinity }
        return 20.0 * log10(combined)
    }

    /// Playback rate reported to the Lock Screen (`MPNowPlayingInfoCenter`): always the listener's
    /// chosen base speed while playing, and `0` otherwise.
    static func lockScreenRate(status: PlaybackStatus, baseSpeed: Float) -> Double {
        status == .playing ? Double(baseSpeed) : 0
    }
}
