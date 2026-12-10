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

@MainActor
private final class TransitionRecorder {
    var events: [SmartSpeedTransition] = []
    var allOnMainThread = true

    func record(_ transition: SmartSpeedTransition) {
        if !Thread.isMainThread { allOnMainThread = false }
        events.append(transition)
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

    private func writeSilenceAndSpeechCaf() throws -> URL {
        let url = FileManager.default.temporaryDirectory.appending(path: "\(UUID().uuidString)-smart-speed.caf")
        let format = try XCTUnwrap(
            AVAudioFormat(commonFormat: .pcmFormatFloat32, sampleRate: sampleRate, channels: 1, interleaved: false)
        )
        let file = try AVAudioFile(
            forWriting: url,
            settings: format.settings,
            commonFormat: .pcmFormatFloat32,
            interleaved: false
        )
        // 1.20 s silence -> 0.50 s speech (-20 dBFS) -> 1.20 s silence -> 0.30 s speech (-20 dBFS)
        // -> 0.30 s silence -> 0.30 s speech (-20 dBFS). At 1x a silence is boosted only once it has lasted
        // 0.58 s (`silenceConfirmSeconds`), so the first two are, and the last is not, whatever buffers the
        // reader chooses.
        let segments: [(frames: Int, isSpeech: Bool)] = [
            (57_600, false),
            (24_000, true),
            (57_600, false),
            (14_400, true),
            (14_400, false),
            (14_400, true)
        ]
        let totalFrames = segments.reduce(0) { $0 + $1.frames }
        let buffer = try XCTUnwrap(AVAudioPCMBuffer(pcmFormat: format, frameCapacity: AVAudioFrameCount(totalFrames)))
        buffer.frameLength = AVAudioFrameCount(totalFrames)
        let data = try XCTUnwrap(buffer.floatChannelData?[0])
        let rms = pow(10.0, -20.0 / 20.0)
        let amplitude = Float(rms * sqrt(2.0))
        let step = 2.0 * Double.pi * 2000.0 / sampleRate
        var offset = 0
        for segment in segments {
            for i in 0..<segment.frames {
                data[offset + i] = segment.isSpeech ? amplitude * Float(sin(step * Double(i))) : 0.0
            }
            offset += segment.frames
        }
        try file.write(from: buffer)
        return url
    }

    private func drainMainQueue() async {
        await withCheckedContinuation { (continuation: CheckedContinuation<Void, Never>) in
            DispatchQueue.main.async {
                continuation.resume()
            }
        }
    }

    private func readAudioSamples(
        from url: URL,
        effects: AudioEffectsState,
        generation: Int = 0,
        onSmartSpeedChange: (@Sendable (SmartSpeedTransition) -> Void)? = nil,
        onPrepareFailure: (@Sendable (AudioProcessingTap.PrepareFailure) -> Void)? = nil,
        finalized: AtomicFlag
    ) async throws -> [Float] {
        let asset = AVURLAsset(url: url)
        let tracks = try await asset.loadTracks(withMediaType: .audio)
        let track = try XCTUnwrap(tracks.first)
        var samples: [Float] = []

        try autoreleasepool {
            let mix = try AudioProcessingTap.makeAudioMix(
                for: track,
                effects: effects,
                generation: generation,
                onSmartSpeedChange: onSmartSpeedChange,
                onPrepareFailure: onPrepareFailure
            ) {
                finalized.set()
            }
            let reader = try AVAssetReader(asset: asset)
            let settings: [String: Any] = [
                AVFormatIDKey: kAudioFormatLinearPCM,
                AVLinearPCMBitDepthKey: 32,
                AVLinearPCMIsFloatKey: true,
                AVLinearPCMIsNonInterleaved: false,
                AVLinearPCMIsBigEndianKey: false
            ]
            let output = AVAssetReaderAudioMixOutput(audioTracks: [track], audioSettings: settings)
            output.audioMix = mix
            XCTAssertTrue(reader.canAdd(output))
            reader.add(output)
            XCTAssertTrue(reader.startReading())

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

    func testEffectsStateTracksAtomicFlagsSpeedSmartSpeedStateAndResetGeneration() {
        let effects = AudioEffectsState()
        XCTAssertFalse(effects.voiceBoost)
        XCTAssertFalse(effects.smartSpeed)
        XCTAssertFalse(effects.hasAnyEffect)
        XCTAssertEqual(effects.baseSpeed, 1.0, accuracy: 1e-5)
        XCTAssertFalse(effects.isPlayerBoosted)
        XCTAssertTrue(effects.analysedThrough.isNaN)
        XCTAssertEqual(effects.rereads, 0)
        XCTAssertEqual(effects.prepares, 0)

        effects.voiceBoost = true
        XCTAssertTrue(effects.hasAnyEffect)

        effects.voiceBoost = false
        effects.smartSpeed = true
        XCTAssertTrue(effects.hasAnyEffect)

        effects.smartSpeed = false
        XCTAssertFalse(effects.hasAnyEffect)

        effects.baseSpeed = 1.5
        XCTAssertEqual(effects.baseSpeed, 1.5, accuracy: 1e-5)

        // Non-finite or non-positive speed writes are ignored.
        effects.baseSpeed = .nan
        effects.baseSpeed = 0
        XCTAssertEqual(effects.baseSpeed, 1.5, accuracy: 1e-5)

        effects.isPlayerBoosted = true
        XCTAssertTrue(effects.isPlayerBoosted)
        effects.isPlayerBoosted = false
        XCTAssertFalse(effects.isPlayerBoosted)

        effects.countReread()
        effects.countReread()
        effects.countPrepare()
        XCTAssertEqual(effects.rereads, 2)
        XCTAssertEqual(effects.prepares, 1)

        effects.analysedThrough = 12.25
        XCTAssertEqual(effects.analysedThrough, 12.25)

        // A reset forgets how far the tap had analysed: it says again on its next buffer.
        let before = effects.resetGeneration
        effects.requestReset()
        XCTAssertEqual(effects.resetGeneration, before &+ 1)
        XCTAssertTrue(effects.analysedThrough.isNaN)
    }

    func testTapProcessesLocalAudioFileAndFinalizesContextWithoutLeaks() async throws {
        let frames = 24_576 // ~0.51 s at 48 kHz
        let url = try writeQuietSpeechCaf(frames: frames)
        defer { try? FileManager.default.removeItem(at: url) }

        let bypassedFinalized = AtomicFlag()
        let bypassedEffects = AudioEffectsState()
        bypassedEffects.voiceBoost = false
        let bypassed = try await readAudioSamples(from: url, effects: bypassedEffects, finalized: bypassedFinalized)

        let boostedFinalized = AtomicFlag()
        let boostedEffects = AudioEffectsState()
        boostedEffects.voiceBoost = true
        let boosted = try await readAudioSamples(from: url, effects: boostedEffects, finalized: boostedFinalized)

        XCTAssertGreaterThanOrEqual(bypassed.count, frames - 1024)
        XCTAssertEqual(bypassed.count, boosted.count)
        XCTAssertTrue(boosted.allSatisfy { $0.isFinite && abs($0) <= 1.0 })

        let steadyStart = bypassed.count / 2
        let bypassedDb = rmsDb(bypassed[steadyStart...])
        let boostedDb = rmsDb(boosted[steadyStart...])
        XCTAssertGreaterThan(boostedDb - bypassedDb, 3.0, "Tap with Voice Boost enabled should lift quiet speech > +3 dB over bypassed tap")

        XCTAssertTrue(bypassedFinalized.value, "Bypassed tap context must finalize when audioMix is released")
        XCTAssertTrue(boostedFinalized.value, "Boosted tap context must finalize when audioMix is released")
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
            // Expected: degrades gracefully without crashing.
            let failure = Failure(error)
            XCTAssertFalse(failure.summary.isEmpty)
        }
    }

    func testTapEmitsSmartSpeedTransitionsOnMainQueueAndBypassesVoiceBoostWhenOff() async throws {
        let url = try writeSilenceAndSpeechCaf()
        defer { try? FileManager.default.removeItem(at: url) }

        let untouchedFinalized = AtomicFlag()
        let untouchedEffects = AudioEffectsState()
        let untouched = try await readAudioSamples(from: url, effects: untouchedEffects, finalized: untouchedFinalized)

        let recorder = await MainActor.run { TransitionRecorder() }
        let smartSpeedFinalized = AtomicFlag()
        let smartSpeedEffects = AudioEffectsState()
        smartSpeedEffects.voiceBoost = false
        smartSpeedEffects.smartSpeed = true

        let smartSpeedSamples = try await readAudioSamples(
            from: url,
            effects: smartSpeedEffects,
            generation: 42,
            onSmartSpeedChange: { transition in
                MainActor.assumeIsolated {
                    recorder.record(transition)
                }
            },
            finalized: smartSpeedFinalized
        )
        await drainMainQueue()

        XCTAssertEqual(smartSpeedSamples, untouched, "Voice Boost must be completely bypassed when only Smart Speed is on")
        XCTAssertTrue(smartSpeedFinalized.value, "Smart Speed tap context must finalize when AVAudioMix is released")

        let (allOnMainThread, events) = await MainActor.run { (recorder.allOnMainThread, recorder.events) }
        XCTAssertTrue(allOnMainThread, "Smart Speed transition callbacks must run on the main queue")
        XCTAssertEqual(events.map(\.generation), [42, 42, 42, 42])
        XCTAssertEqual(events.map(\.isBoosted), [true, false, true, false])

        // The tap says how far it has analysed, and that it was prepared with Smart Speed on.
        let fileEnd = 3.8
        XCTAssertGreaterThanOrEqual(smartSpeedEffects.analysedThrough, fileEnd - 0.2)
        XCTAssertLessThanOrEqual(smartSpeedEffects.analysedThrough, fileEnd + 0.01)
        XCTAssertGreaterThanOrEqual(smartSpeedEffects.prepares, 1)
        guard events.count == 4 else { return }

        // Each transition carries the media time at which it takes effect. Buffer sizes are chosen by
        // the reader, so allow up to one buffer of slack. Entering boost: 220 ms into the silence,
        // although it is reported only once the silence has lasted the confirm time, which would put it
        // 0.36 s later (silence starts at 0.0 s and 1.7 s). Leaving boost: the start of the
        // buffer in which speech returned (speech starts at 1.2 s and 2.9 s).
        let bufferSlack = 0.2
        let boostEntries: [(index: Int, silenceStart: Double)] = [(0, 0.0), (2, 1.7)]
        for (index, silenceStart) in boostEntries {
            let mediaTime = try XCTUnwrap(events[index].mediaTime, "Boost entry \(index) must carry a media time")
            let expected = silenceStart + SmartSpeedController.silenceDebounceSeconds
            XCTAssertGreaterThanOrEqual(mediaTime, expected - bufferSlack, "Boost entry \(index) at \(mediaTime)")
            XCTAssertLessThanOrEqual(mediaTime, expected + bufferSlack, "Boost entry \(index) at \(mediaTime)")
        }
        let boostExits: [(index: Int, speechStart: Double)] = [(1, 1.2), (3, 2.9)]
        for (index, speechStart) in boostExits {
            let mediaTime = try XCTUnwrap(events[index].mediaTime, "Boost exit \(index) must carry a media time")
            XCTAssertGreaterThanOrEqual(mediaTime, speechStart - bufferSlack, "Boost exit \(index) at \(mediaTime)")
            XCTAssertLessThanOrEqual(mediaTime, speechStart + 0.01, "Boost exit \(index) at \(mediaTime)")
        }
    }

    func testTapEmitsNoSmartSpeedTransitionsWhenSmartSpeedIsDisabled() async throws {
        let url = try writeSilenceAndSpeechCaf()
        defer { try? FileManager.default.removeItem(at: url) }

        let recorder = await MainActor.run { TransitionRecorder() }
        let finalized = AtomicFlag()
        let effects = AudioEffectsState()
        effects.voiceBoost = true
        effects.smartSpeed = false

        _ = try await readAudioSamples(
            from: url,
            effects: effects,
            generation: 7,
            onSmartSpeedChange: { transition in
                MainActor.assumeIsolated {
                    recorder.record(transition)
                }
            },
            finalized: finalized
        )
        await drainMainQueue()

        let events = await MainActor.run { recorder.events }
        XCTAssertTrue(events.isEmpty, "Disabled Smart Speed must not emit transition callbacks")
        XCTAssertTrue(finalized.value)
    }

    func testTapEmitsNoSmartSpeedTransitionsWhenNoBoostIsWorthMaking() async throws {
        let url = try writeSilenceAndSpeechCaf()
        defer { try? FileManager.default.removeItem(at: url) }

        for baseSpeed: Float in [1.65, 2.0, 2.5, 3.0] {
            let recorder = await MainActor.run { TransitionRecorder() }
            let finalized = AtomicFlag()
            let effects = AudioEffectsState()
            effects.smartSpeed = true
            effects.baseSpeed = baseSpeed

            _ = try await readAudioSamples(
                from: url,
                effects: effects,
                generation: 99,
                onSmartSpeedChange: { transition in
                    MainActor.assumeIsolated {
                        recorder.record(transition)
                    }
                },
                finalized: finalized
            )
            await drainMainQueue()

            let events = await MainActor.run { recorder.events }
            XCTAssertTrue(
                events.isEmpty,
                "Expected zero transitions when the boost at baseSpeed (\(baseSpeed)) is not worth making"
            )
            XCTAssertTrue(finalized.value)
        }
    }
}
