import Accelerate
import AVFoundation
import Synchronization
import XCTest

private final class AtomicFlag: @unchecked Sendable {
    private let storage = Atomic<Bool>(false)

    func set() {
        storage.store(true, ordering: .relaxed)
    }

    var value: Bool {
        storage.load(ordering: .relaxed)
    }
}

final class AudioProcessingTapTests: XCTestCase {
    private let sampleRate: Double = 48_000

    private func writeQuietSpeechCaf(frames: Int) throws -> URL {
        let url = FileManager.default.temporaryDirectory.appending(path: "\(UUID().uuidString)-voice-boost.caf")
        let format = try XCTUnwrap(
            AVAudioFormat(commonFormat: .pcmFormatFloat32, sampleRate: sampleRate, channels: 1, interleaved: false)
        )
        let file = try AVAudioFile(
            forWriting: url,
            settings: format.settings,
            commonFormat: .pcmFormatFloat32,
            interleaved: false
        )
        let buffer = try XCTUnwrap(AVAudioPCMBuffer(pcmFormat: format, frameCapacity: AVAudioFrameCount(frames)))
        buffer.frameLength = AVAudioFrameCount(frames)
        let data = try XCTUnwrap(buffer.floatChannelData?[0])
        let rms = pow(10.0, -30.0 / 20.0)
        let amplitude = Float(rms * sqrt(2.0))
        let step = 2.0 * Double.pi * 2000.0 / sampleRate
        for i in 0..<frames {
            data[i] = amplitude * Float(sin(step * Double(i)))
        }
        try file.write(from: buffer)
        return url
    }

    private func readAudioSamples(
        from url: URL,
        effects: AudioEffectsState? = nil,
        generation: Int = 0,
        onPrepareFailure: (@Sendable (AudioProcessingTap.PrepareFailure) -> Void)? = nil,
        finalized: AtomicFlag? = nil,
        onBufferRead: ((Int) -> Void)? = nil
    ) async throws -> [Float] {
        let asset = AVURLAsset(url: url)
        let tracks = try await asset.loadTracks(withMediaType: .audio)
        let track = try XCTUnwrap(tracks.first)
        var samples: [Float] = []

        try autoreleasepool {
            let reader = try AVAssetReader(asset: asset)
            let settings: [String: Any] = [
                AVFormatIDKey: kAudioFormatLinearPCM,
                AVLinearPCMBitDepthKey: 32,
                AVLinearPCMIsFloatKey: true,
                AVLinearPCMIsNonInterleaved: false,
                AVLinearPCMIsBigEndianKey: false
            ]
            let output = AVAssetReaderAudioMixOutput(audioTracks: [track], audioSettings: settings)
            if let effects {
                let mix = try AudioProcessingTap.makeAudioMix(
                    for: track,
                    effects: effects,
                    generation: generation,
                    onPrepareFailure: onPrepareFailure
                ) {
                    finalized?.set()
                }
                output.audioMix = mix
            }
            XCTAssertTrue(reader.canAdd(output))
            reader.add(output)
            XCTAssertTrue(reader.startReading())

            var bufferIndex = 0
            while let sampleBuffer = output.copyNextSampleBuffer() {
                if let blockBuffer = CMSampleBufferGetDataBuffer(sampleBuffer) {
                    var totalLength = 0
                    var dataPointer: UnsafeMutablePointer<Int8>?
                    let status = CMBlockBufferGetDataPointer(
                        blockBuffer,
                        atOffset: 0,
                        lengthAtOffsetOut: nil,
                        totalLengthOut: &totalLength,
                        dataPointerOut: &dataPointer
                    )
                    if status == kCMBlockBufferNoErr, let dataPointer, totalLength > 0 {
                        let count = totalLength / MemoryLayout<Float>.size
                        dataPointer.withMemoryRebound(to: Float.self, capacity: count) { floats in
                            samples.append(contentsOf: UnsafeBufferPointer(start: floats, count: count))
                        }
                    }
                }
                bufferIndex += 1
                onBufferRead?(bufferIndex)
            }
            XCTAssertEqual(reader.status, .completed)
        }
        return samples
    }

    private func rmsDb(_ samples: ArraySlice<Float>) -> Double {
        let array = Array(samples)
        var rms: Float = 0
        vDSP_rmsqv(array, 1, &rms, vDSP_Length(array.count))
        return 20.0 * log10(max(Double(rms), 1e-12))
    }

    func testEffectsStateTracksAtomicVoiceBoostFlagAndResetGeneration() {
        let effects = AudioEffectsState()
        XCTAssertFalse(effects.voiceBoost)

        effects.voiceBoost = true
        XCTAssertTrue(effects.voiceBoost)

        effects.voiceBoost = false
        XCTAssertFalse(effects.voiceBoost)

        let before = effects.resetGeneration
        effects.requestReset()
        XCTAssertEqual(effects.resetGeneration, before &+ 1)
    }

    func testTapProcessesVoiceBoostWhenOnBypassesBitIdenticallyWhenOffAndFinalizesWithoutLeaks() async throws {
        let frames = 24_576 // ~0.51 s at 48 kHz
        let url = try writeQuietSpeechCaf(frames: frames)
        defer { try? FileManager.default.removeItem(at: url) }

        let unmixed = try await readAudioSamples(from: url, effects: nil)

        let bypassedFinalized = AtomicFlag()
        let bypassedEffects = AudioEffectsState()
        bypassedEffects.voiceBoost = false
        let bypassed = try await readAudioSamples(from: url, effects: bypassedEffects, finalized: bypassedFinalized)

        let boostedFinalized = AtomicFlag()
        let boostedEffects = AudioEffectsState()
        boostedEffects.voiceBoost = true
        let boosted = try await readAudioSamples(from: url, effects: boostedEffects, finalized: boostedFinalized)

        XCTAssertGreaterThanOrEqual(bypassed.count, frames - 1024)
        XCTAssertEqual(bypassed, unmixed, "Tap with Voice Boost off must leave PCM bit-identical to unmixed audio")
        XCTAssertEqual(bypassed.count, boosted.count)
        XCTAssertTrue(boosted.allSatisfy { $0.isFinite && abs($0) <= 1.0 })

        let steadyStart = bypassed.count / 2
        let bypassedDb = rmsDb(bypassed[steadyStart...])
        let boostedDb = rmsDb(boosted[steadyStart...])
        XCTAssertGreaterThan(boostedDb - bypassedDb, 3.0, "Tap with Voice Boost enabled should lift quiet speech > +3 dB")

        XCTAssertTrue(bypassedFinalized.value, "Bypassed tap context must finalize when audioMix is released")
        XCTAssertTrue(boostedFinalized.value, "Boosted tap context must finalize when audioMix is released")
    }

    func testTapHandlesResetAndLiveVoiceBoostToggleWithoutCrashingOrLeaking() async throws {
        let frames = 24_576
        let url = try writeQuietSpeechCaf(frames: frames)
        defer { try? FileManager.default.removeItem(at: url) }

        let finalized = AtomicFlag()
        let effects = AudioEffectsState()
        effects.voiceBoost = false

        let samples = try await readAudioSamples(
            from: url,
            effects: effects,
            generation: 11,
            finalized: finalized
        ) { bufferIndex in
            if bufferIndex == 2 {
                effects.voiceBoost = true
            } else if bufferIndex == 4 {
                effects.requestReset()
            } else if bufferIndex == 6 {
                effects.voiceBoost = false
            }
        }

        XCTAssertGreaterThanOrEqual(samples.count, frames - 1024)
        XCTAssertTrue(samples.allSatisfy { $0.isFinite && abs($0) <= 1.0 })
        XCTAssertTrue(finalized.value, "Tap context must finalize after live toggles and resets")
    }

    func testMakeAudioMixForAssetBuildsMixAndFinalizesOnRelease() async throws {
        let url = try writeQuietSpeechCaf(frames: 4096)
        defer { try? FileManager.default.removeItem(at: url) }

        let effects = AudioEffectsState()
        effects.voiceBoost = true
        let asset = AVURLAsset(url: url)

        let asyncMix = try await AudioProcessingTap.makeAudioMix(for: asset, effects: effects)
        XCTAssertEqual(asyncMix.inputParameters.count, 1)
        XCTAssertNotNil(asyncMix.inputParameters.first?.audioTapProcessor)

        let tracks = try await asset.loadTracks(withMediaType: .audio)
        let track = try XCTUnwrap(tracks.first)
        let finalized = AtomicFlag()
        try autoreleasepool {
            let mix = try AudioProcessingTap.makeAudioMix(
                for: track,
                effects: effects,
                onFinalize: { finalized.set() }
            )
            XCTAssertEqual(mix.inputParameters.count, 1)
            XCTAssertNotNil(mix.inputParameters.first?.audioTapProcessor)
        }
        XCTAssertTrue(finalized.value, "Tap context must finalize when AVAudioMix is released")
    }

    func testNonAudioFileDegradesGracefullyWithoutCrashing() async throws {
        let url = FileManager.default.temporaryDirectory.appending(path: "\(UUID().uuidString)-not-audio.m4a")
        try Data("not audio".utf8).write(to: url)
        defer { try? FileManager.default.removeItem(at: url) }

        let effects = AudioEffectsState()
        effects.voiceBoost = true
        do {
            _ = try await AudioProcessingTap.makeAudioMix(for: AVURLAsset(url: url), effects: effects)
            XCTFail("Expected non-audio file to fail cleanly without creating a tap")
        } catch {
            let failure = Failure(error)
            XCTAssertFalse(failure.summary.isEmpty)
        }
    }
}
