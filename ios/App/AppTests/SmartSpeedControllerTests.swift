import AVFoundation
import CoreAudioTypes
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

    private func withAudioBufferList<T>(
        channels: [[Float]],
        body: (UnsafeMutablePointer<AudioBufferList>, UInt32) -> T
    ) -> T {
        let channelCount = channels.count
        let frameCount = channels.first?.count ?? 0
        let bufferList = AudioBufferList.allocate(maximumBuffers: max(channelCount, 1))
        defer { free(bufferList.unsafeMutablePointer) }

        var flat = [Float](repeating: 0, count: channelCount * frameCount)
        for ch in 0..<channelCount {
            for i in 0..<frameCount {
                flat[ch * frameCount + i] = channels[ch][i]
            }
        }
        let bytes = UInt32(frameCount * MemoryLayout<Float>.size)
        return flat.withUnsafeMutableBufferPointer { ptr in
            if let base = ptr.baseAddress {
                for ch in 0..<channelCount {
                    bufferList[ch] = AudioBuffer(
                        mNumberChannels: 1,
                        mDataByteSize: bytes,
                        mData: UnsafeMutableRawPointer(base.advanced(by: ch * frameCount))
                    )
                }
            }
            return body(bufferList.unsafeMutablePointer, UInt32(frameCount))
        }
    }

    func testRmsDbMatchesDigitalSilenceKnownSineAndMultiChannelBuffers() {
        let frames = 4800 // 100 ms at 48 kHz (exact integer cycles for 1 kHz)
        let silence = [Float](repeating: 0, count: frames)
        let silenceDb = withAudioBufferList(channels: [silence]) { list, count in
            SmartSpeedController.rmsDb(bufferList: list, frameCount: count)
        }
        XCTAssertEqual(silenceDb, -.infinity)

        let sineMinus20 = sineWave(frequencyHz: 1000, dbfs: -20.0, frames: frames)
        let monoDb = withAudioBufferList(channels: [sineMinus20]) { list, count in
            SmartSpeedController.rmsDb(bufferList: list, frameCount: count)
        }
        XCTAssertEqual(monoDb, -20.0, accuracy: 0.05)

        let stereoEqualDb = withAudioBufferList(channels: [sineMinus20, sineMinus20]) { list, count in
            SmartSpeedController.rmsDb(bufferList: list, frameCount: count)
        }
        XCTAssertEqual(stereoEqualDb, -20.0, accuracy: 0.05)

        // One active channel (-20 dBFS) + one silent channel -> half the mean square power (-3.0103 dB).
        let stereoOneSideDb = withAudioBufferList(channels: [sineMinus20, silence]) { list, count in
            SmartSpeedController.rmsDb(bufferList: list, frameCount: count)
        }
        XCTAssertEqual(stereoOneSideDb, -23.0103, accuracy: 0.05)

        // Single-buffer convenience overload matches as well.
        let directDb = sineMinus20.withUnsafeBufferPointer { SmartSpeedController.rmsDb(samples: $0) }
        XCTAssertEqual(directDb, -20.0, accuracy: 0.05)

        // Non-finite samples must be treated safely as non-silent (0 dBFS) rather than poisoning state.
        var bad = silence
        bad[10] = .nan
        let badDb = withAudioBufferList(channels: [bad]) { list, count in
            SmartSpeedController.rmsDb(bufferList: list, frameCount: count)
        }
        XCTAssertEqual(badDb, 0.0)
    }

    func testShortSilenceBelowDebounceDoesNotBoost() {
        var controller = SmartSpeedController()

        // 200 ms of silence (< 220 ms debounce) must not trigger boost.
        for _ in 0..<10 {
            XCTAssertNil(controller.process(dbfs: -50.0, duration: 0.020, baseSpeed: 1.0, maxAllowedSpeed: 3.0))
            XCTAssertFalse(controller.isBoosted)
        }

        // Speech breaks consecutive silence, resetting the debounce accumulator.
        XCTAssertNil(controller.process(dbfs: -20.0, duration: 0.020, baseSpeed: 1.0, maxAllowedSpeed: 3.0))

        // Another 200 ms of silence still stays unboosted.
        for _ in 0..<10 {
            XCTAssertNil(controller.process(dbfs: -50.0, duration: 0.020, baseSpeed: 1.0, maxAllowedSpeed: 3.0))
            XCTAssertFalse(controller.isBoosted)
        }
    }

    func testSustainedSilenceBoostsOnceAndSpeechSnapsBackImmediately() {
        var controller = SmartSpeedController()

        // 10 * 20 ms = 200 ms: not yet boosted.
        for _ in 0..<10 {
            XCTAssertNil(controller.process(dbfs: -45.0, duration: 0.020, baseSpeed: 1.0, maxAllowedSpeed: 3.0))
        }
        XCTAssertFalse(controller.isBoosted)

        // 11th 20 ms buffer hits 220 ms: emits boosted rate 1.8x exactly once.
        let boosted = controller.process(dbfs: -45.0, duration: 0.020, baseSpeed: 1.0, maxAllowedSpeed: 3.0)
        XCTAssertEqual(boosted ?? 0, 1.8, accuracy: 1e-5)
        XCTAssertTrue(controller.isBoosted)

        // Additional silence emits no redundant transitions.
        for _ in 0..<5 {
            XCTAssertNil(controller.process(dbfs: -60.0, duration: 0.020, baseSpeed: 1.0, maxAllowedSpeed: 3.0))
            XCTAssertTrue(controller.isBoosted)
        }

        // First speech buffer (> -35 dBFS) snaps back immediately (0 ms delay).
        let returned = controller.process(dbfs: -30.0, duration: 0.020, baseSpeed: 1.0, maxAllowedSpeed: 3.0)
        XCTAssertEqual(returned ?? 0, 1.0, accuracy: 1e-5)
        XCTAssertFalse(controller.isBoosted)

        // Continued speech emits no redundant transitions.
        XCTAssertNil(controller.process(dbfs: -18.0, duration: 0.020, baseSpeed: 1.0, maxAllowedSpeed: 3.0))
        XCTAssertFalse(controller.isBoosted)
    }

    func testHysteresisBetweenMinus40AndMinus35PreventsFlapping() {
        var controller = SmartSpeedController()

        // While not boosted, room tone in [-40, -35] dBFS never triggers boost.
        for level in [-39.5, -36.0, -40.0, -35.0, -38.0, -37.0] {
            for _ in 0..<4 {
                XCTAssertNil(controller.process(dbfs: level, duration: 0.050, baseSpeed: 1.0, maxAllowedSpeed: 3.0))
                XCTAssertFalse(controller.isBoosted)
            }
        }

        // Enter boost via sustained silence below -40 dBFS.
        XCTAssertEqual(controller.process(dbfs: -45.0, duration: 0.250), true)
        XCTAssertTrue(controller.isBoosted)

        // While boosted, room tone in [-40, -35] dBFS stays boosted without flapping.
        for level in [-39.0, -36.0, -35.0, -38.5, -40.0] {
            XCTAssertNil(controller.process(dbfs: level, duration: 0.050))
            XCTAssertTrue(controller.isBoosted)
        }

        // Rising above -35 dBFS exits immediately.
        XCTAssertEqual(controller.process(dbfs: -34.9, duration: 0.020), false)
        XCTAssertFalse(controller.isBoosted)

        // Dropping right back into [-40, -35] stays unboosted.
        XCTAssertNil(controller.process(dbfs: -38.0, duration: 0.300))
        XCTAssertFalse(controller.isBoosted)
    }

    func testPostSpeechCooldownSuppressesImmediateReboostAfterSpeechReturn() {
        var controller = SmartSpeedController()

        // Enter boost, then snap back on a short speech onset.
        XCTAssertEqual(controller.process(dbfs: -50.0, duration: 0.250), true)
        XCTAssertEqual(controller.process(dbfs: -20.0, duration: 0.020), false)

        // 220 ms of silence right after speech return must NOT re-boost yet (150 ms consumed by cooldown, only 70 ms silence).
        for _ in 0..<11 {
            XCTAssertNil(controller.process(dbfs: -50.0, duration: 0.020))
            XCTAssertFalse(controller.isBoosted)
        }

        // Another 140 ms (total 360 ms: 150 ms cooldown + 210 ms silence) still stays unboosted.
        for _ in 0..<7 {
            XCTAssertNil(controller.process(dbfs: -50.0, duration: 0.020))
            XCTAssertFalse(controller.isBoosted)
        }

        // Next 20 ms reaches 150 ms cooldown + 230 ms silence -> boosts again.
        XCTAssertEqual(controller.process(dbfs: -50.0, duration: 0.020), true)
        XCTAssertTrue(controller.isBoosted)

        // When normal speech lasts >= 150 ms after speech return, cooldown expires during speech,
        // so the subsequent pause boosts after the standard 220 ms debounce.
        XCTAssertEqual(controller.process(dbfs: -20.0, duration: 0.020), false)
        for _ in 0..<8 {
            XCTAssertNil(controller.process(dbfs: -20.0, duration: 0.020)) // 160 ms of speech
        }
        for _ in 0..<10 {
            XCTAssertNil(controller.process(dbfs: -50.0, duration: 0.020)) // 200 ms of silence
        }
        XCTAssertEqual(controller.process(dbfs: -50.0, duration: 0.020), true) // 220 ms of silence
    }

    func testSpeedCapsAndBaseSpeedChangesAreHonored() {
        // Standard cap (canPlayFastForward == true -> 3.0x).
        XCTAssertEqual(SmartSpeedController.maxAllowedSpeed(canPlayFastForward: true), 3.0, accuracy: 1e-5)
        XCTAssertEqual(SmartSpeedController.effectiveRate(baseSpeed: 0.5, isBoosted: true, canPlayFastForward: true), 0.9, accuracy: 1e-5)
        XCTAssertEqual(SmartSpeedController.effectiveRate(baseSpeed: 1.0, isBoosted: true, canPlayFastForward: true), 1.8, accuracy: 1e-5)
        XCTAssertEqual(SmartSpeedController.effectiveRate(baseSpeed: 1.5, isBoosted: true, canPlayFastForward: true), 2.7, accuracy: 1e-5)
        XCTAssertEqual(SmartSpeedController.effectiveRate(baseSpeed: 2.0, isBoosted: true, canPlayFastForward: true), 3.0, accuracy: 1e-5)
        XCTAssertEqual(SmartSpeedController.effectiveRate(baseSpeed: 3.0, isBoosted: true, canPlayFastForward: true), 3.0, accuracy: 1e-5)

        // Restricted cap (canPlayFastForward == false -> 2.0x).
        XCTAssertEqual(SmartSpeedController.maxAllowedSpeed(canPlayFastForward: false), 2.0, accuracy: 1e-5)
        XCTAssertEqual(SmartSpeedController.effectiveRate(baseSpeed: 1.0, isBoosted: true, canPlayFastForward: false), 1.8, accuracy: 1e-5)
        XCTAssertEqual(SmartSpeedController.effectiveRate(baseSpeed: 1.5, isBoosted: true, canPlayFastForward: false), 2.0, accuracy: 1e-5)
        XCTAssertEqual(SmartSpeedController.effectiveRate(baseSpeed: 2.0, isBoosted: true, canPlayFastForward: false), 2.0, accuracy: 1e-5)
        // Base speed already above restricted cap must never slow down during silence.
        XCTAssertEqual(SmartSpeedController.effectiveRate(baseSpeed: 2.5, isBoosted: true, canPlayFastForward: false), 2.5, accuracy: 1e-5)

        // When base speed already meets cap, no effective rate transition is emitted on silence or speech.
        var capped = SmartSpeedController()
        XCTAssertNil(capped.process(dbfs: -55.0, duration: 0.300, baseSpeed: 3.0, maxAllowedSpeed: 3.0))
        XCTAssertNil(capped.process(dbfs: -20.0, duration: 0.050, baseSpeed: 3.0, maxAllowedSpeed: 3.0))

        var restrictedCapped = SmartSpeedController()
        XCTAssertNil(restrictedCapped.process(dbfs: -55.0, duration: 0.300, baseSpeed: 2.0, maxAllowedSpeed: 2.0))
        XCTAssertNil(restrictedCapped.process(dbfs: -20.0, duration: 0.050, baseSpeed: 2.0, maxAllowedSpeed: 2.0))

        // Recalculating target rate after base speed changes updates boosted and normal rates cleanly.
        var controller = SmartSpeedController()
        XCTAssertEqual(controller.targetRate(baseSpeed: 1.0, maxAllowedSpeed: 3.0), 1.0, accuracy: 1e-5)
        XCTAssertEqual(controller.process(dbfs: -55.0, duration: 0.250), true)
        XCTAssertEqual(controller.targetRate(baseSpeed: 1.0, maxAllowedSpeed: 3.0), 1.8, accuracy: 1e-5)
        XCTAssertEqual(controller.targetRate(baseSpeed: 1.5, maxAllowedSpeed: 3.0), 2.7, accuracy: 1e-5)
        XCTAssertEqual(controller.targetRate(baseSpeed: 2.0, maxAllowedSpeed: 3.0), 3.0, accuracy: 1e-5)
        XCTAssertEqual(controller.targetRate(baseSpeed: 1.5, maxAllowedSpeed: 2.0), 2.0, accuracy: 1e-5)
    }

    func testResetClearsBoostedStateSilenceAccumulatorAndCooldown() {
        var controller = SmartSpeedController()

        // Partial silence before reset must not carry over.
        XCTAssertNil(controller.process(dbfs: -50.0, duration: 0.200))
        controller.reset()
        XCTAssertFalse(controller.isBoosted)
        XCTAssertNil(controller.process(dbfs: -50.0, duration: 0.100))
        XCTAssertFalse(controller.isBoosted)

        // Boosted state is cleared immediately by reset.
        XCTAssertEqual(controller.process(dbfs: -50.0, duration: 0.150), true)
        XCTAssertTrue(controller.isBoosted)
        controller.reset()
        XCTAssertFalse(controller.isBoosted)

        // Cooldown is cleared by reset so silence after reset boosts in the standard 220 ms.
        XCTAssertEqual(controller.process(dbfs: -50.0, duration: 0.250), true)
        XCTAssertEqual(controller.process(dbfs: -20.0, duration: 0.020), false) // starts 150 ms cooldown
        controller.reset()
        XCTAssertEqual(controller.process(dbfs: -50.0, duration: 0.220), true)
    }

    func testResetDebounceKeepsBoostedStateButClearsSilenceAccumulatorAndCooldown() {
        var controller = SmartSpeedController()

        // Partial silence before resetDebounce must not carry over.
        XCTAssertNil(controller.process(dbfs: -50.0, duration: 0.200))
        controller.resetDebounce()
        XCTAssertFalse(controller.isBoosted)
        XCTAssertNil(controller.process(dbfs: -50.0, duration: 0.100))
        XCTAssertFalse(controller.isBoosted)
        XCTAssertEqual(controller.process(dbfs: -50.0, duration: 0.120), true) // 220 ms since resetDebounce

        // Boosted state survives resetDebounce: more silence emits nothing, speech still ends the boost.
        controller.resetDebounce()
        XCTAssertTrue(controller.isBoosted)
        XCTAssertNil(controller.process(dbfs: -50.0, duration: 0.100))
        XCTAssertTrue(controller.isBoosted)
        XCTAssertEqual(controller.process(dbfs: -20.0, duration: 0.020), false) // starts 150 ms cooldown
        XCTAssertFalse(controller.isBoosted)

        // Cooldown is cleared by resetDebounce so silence after it boosts in the standard 220 ms.
        controller.resetDebounce()
        XCTAssertEqual(controller.process(dbfs: -50.0, duration: 0.220), true)
    }

    func testTransitionMediaTimeDefaultsToUnknown() {
        let unknown = SmartSpeedTransition(generation: 3, isBoosted: true)
        XCTAssertEqual(unknown.generation, 3)
        XCTAssertTrue(unknown.isBoosted)
        XCTAssertNil(unknown.mediaTime)

        let timed = SmartSpeedTransition(generation: 3, isBoosted: true, mediaTime: 12.5)
        XCTAssertEqual(timed.mediaTime, 12.5)
        XCTAssertNotEqual(timed, unknown)
        XCTAssertEqual(timed, SmartSpeedTransition(generation: 3, isBoosted: true, mediaTime: 12.5))
    }

    func testProcessesPcmAudioBufferListsEndToEnd() {
        var controller = SmartSpeedController()
        let blockFrames = 1024 // ~21.33 ms at 48 kHz
        let silentBlock = [Float](repeating: 0, count: blockFrames)
        let speechBlock = sineWave(frequencyHz: 1000, dbfs: -20.0, frames: blockFrames)

        var transitions: [Bool] = []
        // 15 silent blocks (~320 ms) -> single true transition once >= 220 ms elapsed.
        for _ in 0..<15 {
            let change = withAudioBufferList(channels: [silentBlock]) { list, count in
                controller.process(bufferList: list, frameCount: count, sampleRate: sampleRate)
            }
            if let change { transitions.append(change) }
        }
        XCTAssertEqual(transitions, [true])
        XCTAssertTrue(controller.isBoosted)

        // First speech block -> single immediate false transition.
        let speechChange = withAudioBufferList(channels: [speechBlock]) { list, count in
            controller.process(bufferList: list, frameCount: count, sampleRate: sampleRate)
        }
        XCTAssertEqual(speechChange, false)
        XCTAssertFalse(controller.isBoosted)

        // Rate-aware PCM overload emits zero transitions when baseSpeed >= maxAllowedSpeed.
        var cappedController = SmartSpeedController()
        var cappedTransitions: [Bool] = []
        for _ in 0..<15 {
            let change = withAudioBufferList(channels: [silentBlock]) { list, count in
                cappedController.processTransition(
                    bufferList: list,
                    frameCount: count,
                    sampleRate: sampleRate,
                    baseSpeed: 2.0,
                    maxAllowedSpeed: 2.0
                )
            }
            if let change { cappedTransitions.append(change) }
        }
        let cappedSpeech = withAudioBufferList(channels: [speechBlock]) { list, count in
            cappedController.processTransition(
                bufferList: list,
                frameCount: count,
                sampleRate: sampleRate,
                baseSpeed: 2.0,
                maxAllowedSpeed: 2.0
            )
        }
        if let cappedSpeech { cappedTransitions.append(cappedSpeech) }
        XCTAssertTrue(cappedTransitions.isEmpty)
    }

    // MARK: - SmartSpeedRatePolicy

    private func makePolicyContext(
        currentGeneration: Int = 5,
        hasCurrentItem: Bool = true,
        smartSpeedEnabled: Bool = true,
        isWanted: Bool = true,
        isTold: Bool = true,
        status: PlaybackStatus = .playing,
        currentRate: Float = 1.0,
        baseSpeed: Float = 1.0,
        canPlayFastForward: Bool = true,
        isMoving: Bool = false,
        isInterrupted: Bool = false
    ) -> SmartSpeedRatePolicy.Context {
        SmartSpeedRatePolicy.Context(
            currentGeneration: currentGeneration,
            hasCurrentItem: hasCurrentItem,
            smartSpeedEnabled: smartSpeedEnabled,
            isWanted: isWanted,
            isTold: isTold,
            status: status,
            currentRate: currentRate,
            baseSpeed: baseSpeed,
            canPlayFastForward: canPlayFastForward,
            isMoving: isMoving,
            isInterrupted: isInterrupted
        )
    }

    func testRatePolicyIgnoresStaleGenerationOrMissingCurrentItem() {
        let context = makePolicyContext(currentGeneration: 5, currentRate: 1.0, baseSpeed: 1.0)
        XCTAssertEqual(
            SmartSpeedRatePolicy.decide(transition: SmartSpeedTransition(generation: 4, isBoosted: true), context: context),
            SmartSpeedRatePolicy.Decision(nextBoosted: nil, rateToApply: nil)
        )
        XCTAssertEqual(
            SmartSpeedRatePolicy.decide(transition: SmartSpeedTransition(generation: 4, isBoosted: false), context: context),
            SmartSpeedRatePolicy.Decision(nextBoosted: nil, rateToApply: nil)
        )

        let noItem = makePolicyContext(currentGeneration: 5, hasCurrentItem: false, currentRate: 1.8)
        XCTAssertEqual(
            SmartSpeedRatePolicy.decide(transition: SmartSpeedTransition(generation: 5, isBoosted: true), context: noItem),
            SmartSpeedRatePolicy.Decision(nextBoosted: nil, rateToApply: nil)
        )
        XCTAssertEqual(
            SmartSpeedRatePolicy.decide(transition: SmartSpeedTransition(generation: 5, isBoosted: false), context: noItem),
            SmartSpeedRatePolicy.Decision(nextBoosted: nil, rateToApply: nil)
        )
    }

    func testRatePolicyGuardsBoostEntryAndRespectsFastForwardCaps() {
        let boost = SmartSpeedTransition(generation: 5, isBoosted: true)

        // Active playback boosts to 1.8x (3.0x cap) and 2.7x at 1.5x base speed.
        XCTAssertEqual(
            SmartSpeedRatePolicy.decide(transition: boost, context: makePolicyContext(currentRate: 1.0, baseSpeed: 1.0)),
            SmartSpeedRatePolicy.Decision(nextBoosted: true, rateToApply: 1.8)
        )
        let decision15 = SmartSpeedRatePolicy.decide(
            transition: boost,
            context: makePolicyContext(currentRate: 1.5, baseSpeed: 1.5, canPlayFastForward: true)
        )
        XCTAssertEqual(decision15.nextBoosted, true)
        XCTAssertEqual(decision15.rateToApply ?? 0, 2.7, accuracy: 0.001)
        XCTAssertEqual(
            SmartSpeedRatePolicy.decide(transition: boost, context: makePolicyContext(currentRate: 2.0, baseSpeed: 2.0, canPlayFastForward: true)),
            SmartSpeedRatePolicy.Decision(nextBoosted: true, rateToApply: 3.0)
        )

        // Restricted fast-forward cap clamps to 2.0x and suppresses boost when baseSpeed >= 2.0x.
        XCTAssertEqual(
            SmartSpeedRatePolicy.decide(transition: boost, context: makePolicyContext(currentRate: 1.5, baseSpeed: 1.5, canPlayFastForward: false)),
            SmartSpeedRatePolicy.Decision(nextBoosted: true, rateToApply: 2.0)
        )
        XCTAssertEqual(
            SmartSpeedRatePolicy.decide(transition: boost, context: makePolicyContext(currentRate: 2.0, baseSpeed: 2.0, canPlayFastForward: false)),
            SmartSpeedRatePolicy.Decision(nextBoosted: nil, rateToApply: nil)
        )
        XCTAssertEqual(
            SmartSpeedRatePolicy.decide(transition: boost, context: makePolicyContext(currentRate: 3.0, baseSpeed: 3.0, canPlayFastForward: true)),
            SmartSpeedRatePolicy.Decision(nextBoosted: nil, rateToApply: nil)
        )

        // Every guard condition blocks boost entry and never applies a non-zero rate when paused/stopped.
        let blockedContexts = [
            makePolicyContext(smartSpeedEnabled: false),
            makePolicyContext(isWanted: false),
            makePolicyContext(isTold: false),
            makePolicyContext(status: .paused, currentRate: 0),
            makePolicyContext(status: .waiting, currentRate: 1.0),
            makePolicyContext(status: .failed, currentRate: 0),
            makePolicyContext(currentRate: 0),
            makePolicyContext(isMoving: true),
            makePolicyContext(isInterrupted: true)
        ]
        for blocked in blockedContexts {
            XCTAssertEqual(
                SmartSpeedRatePolicy.decide(transition: boost, context: blocked),
                SmartSpeedRatePolicy.Decision(nextBoosted: nil, rateToApply: nil)
            )
        }
    }

    func testRatePolicySnapBackRestoresBaseRateOnStallAndNeverStartsPausedOrInterruptedPlayer() {
        let snapBack = SmartSpeedTransition(generation: 5, isBoosted: false)

        // Normal speech snap-back while playing at 1.8x restores 1.0x.
        XCTAssertEqual(
            SmartSpeedRatePolicy.decide(transition: snapBack, context: makePolicyContext(status: .playing, currentRate: 1.8, baseSpeed: 1.0)),
            SmartSpeedRatePolicy.Decision(nextBoosted: false, rateToApply: 1.0)
        )

        // Critical bug fix: if playback briefly stalled (.waiting) while boosted, speech onset must STILL
        // clear isSmartSpeedBoosted and restore baseSpeed so playback never resumes stuck at 1.8x.
        XCTAssertEqual(
            SmartSpeedRatePolicy.decide(transition: snapBack, context: makePolicyContext(status: .waiting, currentRate: 1.8, baseSpeed: 1.0)),
            SmartSpeedRatePolicy.Decision(nextBoosted: false, rateToApply: 1.0)
        )

        // Snap-back while already at baseSpeed clears boosted flag without redundant rate write.
        XCTAssertEqual(
            SmartSpeedRatePolicy.decide(transition: snapBack, context: makePolicyContext(status: .playing, currentRate: 1.0, baseSpeed: 1.0)),
            SmartSpeedRatePolicy.Decision(nextBoosted: false, rateToApply: nil)
        )

        // Paused, stopped, or interrupted players clear boosted flag but NEVER get a non-zero rate.
        let mustNotTouchRate = [
            makePolicyContext(isWanted: false, isTold: false, status: .paused, currentRate: 0, baseSpeed: 1.0),
            makePolicyContext(isTold: false, status: .paused, currentRate: 1.8, baseSpeed: 1.0),
            makePolicyContext(status: .waiting, currentRate: 0, baseSpeed: 1.0),
            makePolicyContext(status: .playing, currentRate: 1.8, baseSpeed: 1.0, isInterrupted: true)
        ]
        for ctx in mustNotTouchRate {
            XCTAssertEqual(
                SmartSpeedRatePolicy.decide(transition: snapBack, context: ctx),
                SmartSpeedRatePolicy.Decision(nextBoosted: false, rateToApply: nil)
            )
        }
    }

    func testRatePolicyResetRateAndLockScreenBaseSpeed() {
        // Reset restores base speed only when a boost was active during uninterrupted playback.
        XCTAssertEqual(
            SmartSpeedRatePolicy.rateOnReset(wasBoosted: true, isTold: true, currentRate: 1.8, baseSpeed: 1.0, isInterrupted: false),
            1.0
        )
        XCTAssertNil(SmartSpeedRatePolicy.rateOnReset(wasBoosted: false, isTold: true, currentRate: 1.8, baseSpeed: 1.0, isInterrupted: false))
        XCTAssertNil(SmartSpeedRatePolicy.rateOnReset(wasBoosted: true, isTold: false, currentRate: 1.8, baseSpeed: 1.0, isInterrupted: false))
        XCTAssertNil(SmartSpeedRatePolicy.rateOnReset(wasBoosted: true, isTold: true, currentRate: 0, baseSpeed: 1.0, isInterrupted: false))
        XCTAssertNil(SmartSpeedRatePolicy.rateOnReset(wasBoosted: true, isTold: true, currentRate: 1.8, baseSpeed: 1.0, isInterrupted: true))
        XCTAssertNil(SmartSpeedRatePolicy.rateOnReset(wasBoosted: true, isTold: true, currentRate: 1.0, baseSpeed: 1.0, isInterrupted: false))

        // Lock Screen always reports the listener's base speed when playing and 0 otherwise.
        XCTAssertEqual(SmartSpeedRatePolicy.lockScreenRate(status: .playing, baseSpeed: 1.25), 1.25, accuracy: 1e-5)
        XCTAssertEqual(SmartSpeedRatePolicy.lockScreenRate(status: .waiting, baseSpeed: 1.25), 0)
        XCTAssertEqual(SmartSpeedRatePolicy.lockScreenRate(status: .paused, baseSpeed: 1.25), 0)
        XCTAssertEqual(SmartSpeedRatePolicy.lockScreenRate(status: .failed, baseSpeed: 1.25), 0)
    }
}
