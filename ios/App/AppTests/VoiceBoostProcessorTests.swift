import Accelerate
import AudioToolbox
import XCTest

final class VoiceBoostProcessorTests: XCTestCase {
    private let sampleRate: Double = 48_000
    private let blockSize: Int = 1024

    /// Generates a sine wave with the requested RMS level in dBFS (`0 dBFS` = peak `sqrt(2)` -> here `rms = 10^(dbfs/20)`).
    private func sineWave(frequencyHz: Double, dbfs: Double, frames: Int) -> [Float] {
        let rms = pow(10.0, dbfs / 20.0)
        let amplitude = Float(rms * sqrt(2.0))
        let step = 2.0 * Double.pi * frequencyHz / sampleRate
        return (0..<frames).map { i in amplitude * Float(sin(step * Double(i))) }
    }

    private func rms(_ samples: ArraySlice<Float>) -> Float {
        let array = Array(samples)
        var value: Float = 0
        vDSP_rmsqv(array, 1, &value, vDSP_Length(array.count))
        return value
    }

    private func db(_ linear: Float) -> Double {
        20.0 * log10(max(Double(linear), 1e-12))
    }

    /// Runs `processor.process` over non-interleaved channel arrays in `blockSize` chunks, returning the processed channels.
    private func run(_ processor: VoiceBoostProcessor, channels input: [[Float]], enabled: Bool) -> [[Float]] {
        var channels = input
        let channelCount = channels.count
        let totalFrames = channels[0].count
        let bufferList = AudioBufferList.allocate(maximumBuffers: channelCount)
        defer { free(bufferList.unsafeMutablePointer) }

        var offset = 0
        while offset < totalFrames {
            let chunk = min(blockSize, totalFrames - offset)
            let bytes = UInt32(chunk * MemoryLayout<Float>.size)
            var flat = [Float](repeating: 0, count: channelCount * chunk)
            for ch in 0..<channelCount {
                for i in 0..<chunk {
                    flat[ch * chunk + i] = channels[ch][offset + i]
                }
            }
            flat.withUnsafeMutableBufferPointer { ptr in
                guard let base = ptr.baseAddress else { return }
                for ch in 0..<channelCount {
                    bufferList[ch] = AudioBuffer(
                        mNumberChannels: 1,
                        mDataByteSize: bytes,
                        mData: UnsafeMutableRawPointer(base.advanced(by: ch * chunk))
                    )
                }
                processor.process(bufferList: bufferList.unsafeMutablePointer, frameCount: UInt32(chunk), enabled: enabled)
            }
            for ch in 0..<channelCount {
                for i in 0..<chunk {
                    channels[ch][offset + i] = flat[ch * chunk + i]
                }
            }
            offset += chunk
        }
        return channels
    }

    func testQuietSpeechGetsMeasurableGainWhenEnabledAndBitIdenticalWhenBypassed() throws {
        let processor = VoiceBoostProcessor()
        try processor.prepare(sampleRate: sampleRate, channelCount: 1, maxFrames: UInt32(blockSize))

        let totalFrames = blockSize * 24 // ~0.51 s at 48 kHz
        let quietSpeech = sineWave(frequencyHz: 2000, dbfs: -30.0, frames: totalFrames)

        let bypassed = run(processor, channels: [quietSpeech], enabled: false)[0]
        XCTAssertEqual(bypassed, quietSpeech, "Bypassed output must be bit-identical to input")

        let boosted = run(processor, channels: [quietSpeech], enabled: true)[0]
        let steadyStart = totalFrames / 2
        let inputDb = db(rms(quietSpeech[steadyStart...]))
        let outputDb = db(rms(boosted[steadyStart...]))
        let gainDb = outputDb - inputDb

        XCTAssertGreaterThan(gainDb, 4.5, "Quiet speech (-30 dBFS at 2 kHz) should receive full +5 dB net makeup plus presence lift; got \(gainDb) dB")
        XCTAssertTrue(boosted.allSatisfy { $0.isFinite && abs($0) <= 1.0 })
    }

    func testFullScalePeaksStayLimitedBelowClippingWithNoNaNOrInf() throws {
        let processor = VoiceBoostProcessor()
        try processor.prepare(sampleRate: sampleRate, channelCount: 1, maxFrames: UInt32(blockSize))

        let totalFrames = blockSize * 24
        let step = 2.0 * Double.pi * 1000.0 / sampleRate
        let fullScale: [Float] = (0..<totalFrames).map { i in Float(sin(step * Double(i))) }

        let output = run(processor, channels: [fullScale], enabled: true)[0]
        XCTAssertTrue(output.allSatisfy { $0.isFinite }, "Output must never contain NaN or Inf")

        let overallPeak = output.map { abs($0) }.max() ?? 0
        XCTAssertLessThanOrEqual(overallPeak, 1.0, "Output must never exceed digital full scale (1.0)")

        let steadyPeak = output[(totalFrames / 2)...].map { abs($0) }.max() ?? 0
        XCTAssertLessThanOrEqual(steadyPeak, 0.95, "Steady-state full-scale signal should be limited near -1.0 dBFS")
    }

    func testLowFrequencyRumbleIsAttenuatedRelativeToSpeechBand() throws {
        let processor = VoiceBoostProcessor()
        try processor.prepare(sampleRate: sampleRate, channelCount: 1, maxFrames: UInt32(blockSize))

        let totalFrames = blockSize * 24
        let rumble = sineWave(frequencyHz: 40, dbfs: -25.0, frames: totalFrames)
        let speech = sineWave(frequencyHz: 2000, dbfs: -25.0, frames: totalFrames)

        let rumbleOut = run(processor, channels: [rumble], enabled: true)[0]
        processor.reset()
        let speechOut = run(processor, channels: [speech], enabled: true)[0]

        let steadyStart = totalFrames / 2
        let rumbleDb = db(rms(rumbleOut[steadyStart...]))
        let speechDb = db(rms(speechOut[steadyStart...]))

        XCTAssertLessThan(rumbleDb, speechDb - 10.0, "40 Hz rumble (\(rumbleDb) dBFS) should be attenuated >= 10 dB relative to 2 kHz speech (\(speechDb) dBFS)")
    }

    func testResetClearsStateCleanlyAndNonFiniteInputDoesNotPoisonProcessor() throws {
        let processor = VoiceBoostProcessor()
        try processor.prepare(sampleRate: sampleRate, channelCount: 1, maxFrames: UInt32(blockSize))

        let loud = sineWave(frequencyHz: 1000, dbfs: -3.0, frames: blockSize * 8)
        _ = run(processor, channels: [loud], enabled: true)

        // Feed a buffer containing NaN and +/-Infinity.
        var bad = [Float](repeating: 0.1, count: blockSize)
        bad[10] = .nan
        bad[20] = .infinity
        bad[30] = -.infinity
        let sanitizedOut = run(processor, channels: [bad], enabled: true)[0]
        XCTAssertTrue(sanitizedOut.allSatisfy { $0.isFinite && abs($0) <= 1.0 })

        // Reset, then feed silence: output must be finite and stay silent without spikes.
        processor.reset()
        let silence = [Float](repeating: 0, count: blockSize * 4)
        let silenceOut = run(processor, channels: [silence], enabled: true)[0]
        XCTAssertTrue(silenceOut.allSatisfy { $0.isFinite })
        XCTAssertLessThan(rms(silenceOut[...]), 1e-4, "Silence after reset should remain near zero")

        // Subsequent speech still gets clean gain lift.
        let speech = sineWave(frequencyHz: 2000, dbfs: -30.0, frames: blockSize * 16)
        let speechOut = run(processor, channels: [speech], enabled: true)[0]
        XCTAssertTrue(speechOut.allSatisfy { $0.isFinite && abs($0) <= 1.0 })
        XCTAssertGreaterThan(db(rms(speechOut[(speechOut.count / 2)...])), -27.0)
    }

    func testProcessesStereoNonInterleavedBuffersCleanly() throws {
        let processor = VoiceBoostProcessor()
        try processor.prepare(sampleRate: sampleRate, channelCount: 2, maxFrames: UInt32(blockSize))

        let totalFrames = blockSize * 16
        let left = sineWave(frequencyHz: 1500, dbfs: -30.0, frames: totalFrames)
        let right = sineWave(frequencyHz: 2500, dbfs: -30.0, frames: totalFrames)

        let output = run(processor, channels: [left, right], enabled: true)
        XCTAssertEqual(output.count, 2)
        for ch in 0..<2 {
            XCTAssertTrue(output[ch].allSatisfy { $0.isFinite && abs($0) <= 1.0 })
            let outDb = db(rms(output[ch][(totalFrames / 2)...]))
            XCTAssertGreaterThan(outDb, -27.0)
        }
    }
}
