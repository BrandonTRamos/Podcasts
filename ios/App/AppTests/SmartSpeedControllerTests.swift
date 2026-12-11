import Foundation
import XCTest

final class SmartSpeedControllerTests: XCTestCase {
    private let sampleRate: Double = 48_000

    private func sineWave(frequencyHz: Double, dbfs: Double, frames: Int) -> [Float] {
        let rms = pow(10.0, dbfs / 20.0)
        let amplitude = Float(rms * sqrt(2.0))
        let step = 2.0 * Double.pi * frequencyHz / sampleRate
        return (0..<frames).map { i in amplitude * Float(sin(step * Double(i))) }
    }

    func testSilenceAndSpeechThresholdsPreserveHysteresisBand() {
        XCTAssertEqual(SmartSpeedController.silenceThresholdDb, -40.0)
        XCTAssertEqual(SmartSpeedController.speechThresholdDb, -35.0)
        XCTAssertLessThan(SmartSpeedController.silenceThresholdDb, SmartSpeedController.speechThresholdDb)
    }

    func testRmsDbMeasuresDigitalSilenceKnownSineMultiChannelAndSliceRanges() {
        let frames = 4800 // 100 ms at 48 kHz (exact integer cycles for 1 kHz)
        let silence = [Float](repeating: 0, count: frames)
        XCTAssertEqual(SmartSpeedController.rmsDb(channels: [silence], offset: 0, count: frames), -.infinity)
        XCTAssertEqual(SmartSpeedController.rmsDb(channels: [], offset: 0, count: frames), -.infinity)
        XCTAssertEqual(SmartSpeedController.rmsDb(channels: [silence], offset: 0, count: 0), -.infinity)

        let sineMinus20 = sineWave(frequencyHz: 1000, dbfs: -20.0, frames: frames)
        XCTAssertEqual(SmartSpeedController.rmsDb(channels: [sineMinus20], offset: 0, count: frames), -20.0, accuracy: 0.05)

        // Stereo equal channels keep the same RMS level.
        XCTAssertEqual(
            SmartSpeedController.rmsDb(channels: [sineMinus20, sineMinus20], offset: 0, count: frames),
            -20.0,
            accuracy: 0.05
        )

        // One active channel (-20 dBFS) + one silent channel -> half mean square power (-3.0103 dB).
        XCTAssertEqual(
            SmartSpeedController.rmsDb(channels: [sineMinus20, silence], offset: 0, count: frames),
            -23.0103,
            accuracy: 0.05
        )

        // Subrange offset + count measures only the requested window.
        let concatenated = silence + sineMinus20
        XCTAssertEqual(SmartSpeedController.rmsDb(channels: [concatenated], offset: 0, count: frames), -.infinity)
        XCTAssertEqual(SmartSpeedController.rmsDb(channels: [concatenated], offset: frames, count: frames), -20.0, accuracy: 0.05)

        // Non-finite samples return 0 dBFS so corrupt audio is never misclassified as silence.
        var bad = silence
        bad[10] = .nan
        XCTAssertEqual(SmartSpeedController.rmsDb(channels: [bad], offset: 0, count: frames), 0.0)
    }

    func testLockScreenRateReportsBaseSpeedOnlyWhilePlaying() {
        XCTAssertEqual(SmartSpeedController.lockScreenRate(status: .playing, baseSpeed: 1.25), 1.25, accuracy: 1e-5)
        XCTAssertEqual(SmartSpeedController.lockScreenRate(status: .playing, baseSpeed: 2.5), 2.5, accuracy: 1e-5)
        XCTAssertEqual(SmartSpeedController.lockScreenRate(status: .waiting, baseSpeed: 1.25), 0)
        XCTAssertEqual(SmartSpeedController.lockScreenRate(status: .paused, baseSpeed: 1.25), 0)
        XCTAssertEqual(SmartSpeedController.lockScreenRate(status: .failed, baseSpeed: 1.25), 0)
    }
}
