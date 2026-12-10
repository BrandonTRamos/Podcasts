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

    /// Continuous silence needed to boost at 1x: 220 ms, plus 0.15 s of real time at 1.8x twice (lead and span).
    private let confirmAt1x = SmartSpeedController.silenceConfirmSeconds(baseSpeed: 1.0)

    /// How many 20 ms buffers reach `confirmAt1x`.
    private var buffersToConfirm: Int { Int((confirmAt1x / 0.020).rounded(.up)) }

    func testBoostedRateIsCappedAt2xAndOnlyMadeWhenWorthIt() {
        XCTAssertEqual(SmartSpeedController.boostedRate(baseSpeed: 0.5), 0.9, accuracy: 1e-5)
        XCTAssertEqual(SmartSpeedController.boostedRate(baseSpeed: 1.0), 1.8, accuracy: 1e-5)
        // 1.15 * 1.8 = 2.07, above the 2x that Apple promises for every item.
        XCTAssertEqual(SmartSpeedController.boostedRate(baseSpeed: 1.15), 2.0, accuracy: 1e-5)
        XCTAssertEqual(SmartSpeedController.boostedRate(baseSpeed: 1.5), 2.0, accuracy: 1e-5)
        // 2.0 / 1.6 is exactly the minimum ratio, though `Float` rounding puts it a little under 1.25.
        XCTAssertEqual(SmartSpeedController.boostedRate(baseSpeed: 1.6), 2.0, accuracy: 1e-5)
        // 2.0 / 1.65 is less than 1.25: not worth two rate changes.
        XCTAssertEqual(SmartSpeedController.boostedRate(baseSpeed: 1.65), 1.65, accuracy: 1e-5)
        XCTAssertEqual(SmartSpeedController.boostedRate(baseSpeed: 2.0), 2.0, accuracy: 1e-5)
        // Base speed already above the cap must never slow down during silence.
        XCTAssertEqual(SmartSpeedController.boostedRate(baseSpeed: 2.5), 2.5, accuracy: 1e-5)
        XCTAssertEqual(SmartSpeedController.boostedRate(baseSpeed: 3.0), 3.0, accuracy: 1e-5)

        XCTAssertEqual(SmartSpeedController.effectiveRate(baseSpeed: 1.15, isBoosted: true), 2.0, accuracy: 1e-5)
        XCTAssertEqual(SmartSpeedController.effectiveRate(baseSpeed: 1.15, isBoosted: false), 1.15, accuracy: 1e-5)
    }

    func testLeadSpanAndConfirmTimeAreRealTimeAtTheBoostedRate() {
        // At 2x (from 1.15x): 0.15 s of real time is 0.30 s of media.
        XCTAssertEqual(SmartSpeedController.unboostLeadSeconds(baseSpeed: 1.15), 0.30, accuracy: 1e-6)
        XCTAssertEqual(SmartSpeedController.minimumBoostSpanSeconds(baseSpeed: 1.15), 0.30, accuracy: 1e-6)
        XCTAssertEqual(SmartSpeedController.silenceConfirmSeconds(baseSpeed: 1.15), 0.82, accuracy: 1e-6)
        // At 1.8x (from 1x).
        XCTAssertEqual(SmartSpeedController.unboostLeadSeconds(baseSpeed: 1.0), 0.27, accuracy: 1e-6)
        XCTAssertEqual(SmartSpeedController.minimumBoostSpanSeconds(baseSpeed: 1.0), 0.27, accuracy: 1e-6)
        XCTAssertEqual(confirmAt1x, 0.76, accuracy: 1e-6)
    }

    func testSilenceShorterThanTheConfirmTimeDoesNotBoost() {
        var controller = SmartSpeedController()

        // One buffer short of the confirm time must not trigger boost.
        for _ in 0..<(buffersToConfirm - 1) {
            XCTAssertNil(controller.processTransition(dbfs: -50.0, duration: 0.020, baseSpeed: 1.0))
            XCTAssertFalse(controller.isBoosted)
        }

        // Speech breaks consecutive silence, resetting the accumulator.
        XCTAssertNil(controller.processTransition(dbfs: -20.0, duration: 0.020, baseSpeed: 1.0))

        // The same again still stays unboosted.
        for _ in 0..<(buffersToConfirm - 1) {
            XCTAssertNil(controller.processTransition(dbfs: -50.0, duration: 0.020, baseSpeed: 1.0))
            XCTAssertFalse(controller.isBoosted)
        }
    }

    func testConfirmedSilenceBoostsOnceBackdatedToTheDebounceAndSpeechSnapsBackImmediately() {
        var controller = SmartSpeedController()

        for _ in 0..<(buffersToConfirm - 1) {
            XCTAssertNil(controller.processTransition(dbfs: -45.0, duration: 0.020, baseSpeed: 1.0))
        }
        XCTAssertFalse(controller.isBoosted)

        // The buffer that reaches the confirm time boosts exactly once, to 1.8x.
        XCTAssertEqual(controller.processTransition(dbfs: -45.0, duration: 0.020, baseSpeed: 1.0), true)
        XCTAssertTrue(controller.isBoosted)
        XCTAssertEqual(controller.targetRate(baseSpeed: 1.0), 1.8, accuracy: 1e-5)
        // It takes effect 220 ms into the silence, which began this long before the end of the buffer.
        let silence = Double(buffersToConfirm) * 0.020
        XCTAssertEqual(
            controller.boostBackdateSeconds,
            silence - SmartSpeedController.silenceDebounceSeconds,
            accuracy: 1e-9
        )

        // Additional silence emits no redundant transitions, and does not move the boost's start.
        for _ in 0..<5 {
            XCTAssertNil(controller.processTransition(dbfs: -60.0, duration: 0.020, baseSpeed: 1.0))
            XCTAssertTrue(controller.isBoosted)
        }

        // First speech buffer (> -35 dBFS) snaps back immediately (0 ms delay).
        XCTAssertEqual(controller.processTransition(dbfs: -30.0, duration: 0.020, baseSpeed: 1.0), false)
        XCTAssertFalse(controller.isBoosted)
        XCTAssertEqual(controller.targetRate(baseSpeed: 1.0), 1.0, accuracy: 1e-5)

        // Continued speech emits no redundant transitions.
        XCTAssertNil(controller.processTransition(dbfs: -18.0, duration: 0.020, baseSpeed: 1.0))
        XCTAssertFalse(controller.isBoosted)
    }

    func testConfirmTimeFollowsTheBaseSpeed() {
        // At 1.15x the boost is 2x, so 0.82 s of silence is needed.
        var controller = SmartSpeedController()
        XCTAssertNil(controller.process(dbfs: -50.0, duration: 0.81, baseSpeed: 1.15))
        XCTAssertEqual(controller.process(dbfs: -50.0, duration: 0.01, baseSpeed: 1.15), true)
        XCTAssertEqual(controller.boostBackdateSeconds, 0.82 - 0.22, accuracy: 1e-6)
    }

    func testHysteresisBetweenMinus40AndMinus35PreventsFlapping() {
        var controller = SmartSpeedController()

        // While not boosted, room tone in [-40, -35] dBFS never triggers boost.
        for level in [-39.5, -36.0, -40.0, -35.0, -38.0, -37.0] {
            for _ in 0..<4 {
                XCTAssertNil(controller.process(dbfs: level, duration: 0.250, baseSpeed: 1.0))
                XCTAssertFalse(controller.isBoosted)
            }
        }

        // Enter boost via sustained silence below -40 dBFS.
        XCTAssertEqual(controller.process(dbfs: -45.0, duration: confirmAt1x, baseSpeed: 1.0), true)
        XCTAssertTrue(controller.isBoosted)

        // While boosted, room tone in [-40, -35] dBFS stays boosted without flapping.
        for level in [-39.0, -36.0, -35.0, -38.5, -40.0] {
            XCTAssertNil(controller.process(dbfs: level, duration: 0.050, baseSpeed: 1.0))
            XCTAssertTrue(controller.isBoosted)
        }

        // Rising above -35 dBFS exits immediately.
        XCTAssertEqual(controller.process(dbfs: -34.9, duration: 0.020, baseSpeed: 1.0), false)
        XCTAssertFalse(controller.isBoosted)

        // Dropping right back into [-40, -35] stays unboosted.
        XCTAssertNil(controller.process(dbfs: -38.0, duration: 1.0, baseSpeed: 1.0))
        XCTAssertFalse(controller.isBoosted)
    }

    func testPostSpeechCooldownSuppressesImmediateReboostAfterSpeechReturn() {
        var controller = SmartSpeedController()

        // Enter boost, then snap back on a short speech onset.
        XCTAssertEqual(controller.process(dbfs: -50.0, duration: confirmAt1x, baseSpeed: 1.0), true)
        XCTAssertEqual(controller.process(dbfs: -20.0, duration: 0.020, baseSpeed: 1.0), false)

        // The first 150 ms of silence after speech returns is cooldown, and does not count.
        XCTAssertNil(controller.process(dbfs: -50.0, duration: 0.150, baseSpeed: 1.0))
        XCTAssertNil(controller.process(dbfs: -50.0, duration: confirmAt1x - 0.010, baseSpeed: 1.0))
        XCTAssertFalse(controller.isBoosted)
        XCTAssertEqual(controller.process(dbfs: -50.0, duration: 0.010, baseSpeed: 1.0), true)

        // Cooldown straddling a buffer: 150 ms of it, then the rest counts as silence.
        XCTAssertEqual(controller.process(dbfs: -20.0, duration: 0.020, baseSpeed: 1.0), false)
        XCTAssertNil(controller.process(dbfs: -50.0, duration: 0.150 + confirmAt1x - 0.010, baseSpeed: 1.0))
        XCTAssertEqual(controller.process(dbfs: -50.0, duration: 0.010, baseSpeed: 1.0), true)

        // When normal speech lasts >= 150 ms after speech return, cooldown expires during speech,
        // so the next pause boosts after the confirm time alone.
        XCTAssertEqual(controller.process(dbfs: -20.0, duration: 0.020, baseSpeed: 1.0), false)
        for _ in 0..<8 {
            XCTAssertNil(controller.process(dbfs: -20.0, duration: 0.020, baseSpeed: 1.0)) // 160 ms of speech
        }
        XCTAssertNil(controller.process(dbfs: -50.0, duration: confirmAt1x - 0.010, baseSpeed: 1.0))
        XCTAssertEqual(controller.process(dbfs: -50.0, duration: 0.010, baseSpeed: 1.0), true)
    }

    func testNoTransitionWhenNoBoostIsWorthMaking() {
        // When the boost would not raise the rate by at least 1.25 times, no transition is emitted on
        // silence or speech.
        for baseSpeed: Float in [1.65, 2.0, 2.5, 3.0] {
            var controller = SmartSpeedController()
            XCTAssertNil(controller.processTransition(dbfs: -55.0, duration: 2.0, baseSpeed: baseSpeed))
            XCTAssertNil(controller.processTransition(dbfs: -20.0, duration: 0.050, baseSpeed: baseSpeed))
        }

        // Recalculating target rate after base speed changes updates boosted and normal rates cleanly.
        var controller = SmartSpeedController()
        XCTAssertEqual(controller.targetRate(baseSpeed: 1.0), 1.0, accuracy: 1e-5)
        XCTAssertEqual(controller.process(dbfs: -55.0, duration: 1.0, baseSpeed: 1.0), true)
        XCTAssertEqual(controller.targetRate(baseSpeed: 1.0), 1.8, accuracy: 1e-5)
        XCTAssertEqual(controller.targetRate(baseSpeed: 1.5), 2.0, accuracy: 1e-5)
        XCTAssertEqual(controller.targetRate(baseSpeed: 1.65), 1.65, accuracy: 1e-5)
    }

    func testResetClearsBoostedStateSilenceAccumulatorAndCooldown() {
        var controller = SmartSpeedController()

        // Partial silence before reset must not carry over.
        XCTAssertNil(controller.process(dbfs: -50.0, duration: confirmAt1x - 0.010, baseSpeed: 1.0))
        controller.reset()
        XCTAssertFalse(controller.isBoosted)
        XCTAssertNil(controller.process(dbfs: -50.0, duration: 0.100, baseSpeed: 1.0))
        XCTAssertFalse(controller.isBoosted)

        // Boosted state is cleared immediately by reset.
        XCTAssertEqual(controller.process(dbfs: -50.0, duration: confirmAt1x, baseSpeed: 1.0), true)
        XCTAssertTrue(controller.isBoosted)
        controller.reset()
        XCTAssertFalse(controller.isBoosted)

        // Cooldown is cleared by reset so silence after reset boosts after the confirm time alone.
        XCTAssertEqual(controller.process(dbfs: -50.0, duration: confirmAt1x, baseSpeed: 1.0), true)
        XCTAssertEqual(controller.process(dbfs: -20.0, duration: 0.020, baseSpeed: 1.0), false) // starts cooldown
        controller.reset()
        XCTAssertEqual(controller.process(dbfs: -50.0, duration: confirmAt1x, baseSpeed: 1.0), true)
    }

    func testAdoptTakesThePlayersStateAndClearsSilenceAccumulatorAndCooldown() {
        var controller = SmartSpeedController()

        // Read ahead past a boost's end, the tap is not boosted, but the player at the playhead still is.
        // Taking the player's state, speech that follows still ends the boost, even after a short silence.
        XCTAssertNil(controller.process(dbfs: -50.0, duration: 0.300, baseSpeed: 1.0))
        controller.adopt(isBoosted: true)
        XCTAssertTrue(controller.isBoosted)
        XCTAssertNil(controller.processTransition(dbfs: -50.0, duration: 0.100, baseSpeed: 1.0))
        XCTAssertEqual(controller.processTransition(dbfs: -20.0, duration: 0.020, baseSpeed: 1.0), false)
        XCTAssertFalse(controller.isBoosted)

        // Read ahead into a boost the player has not reached: the tap is boosted, the player not. Taking its
        // state, a silence must be confirmed again before a boost is reported.
        XCTAssertEqual(controller.process(dbfs: -50.0, duration: 0.150 + confirmAt1x, baseSpeed: 1.0), true)
        controller.adopt(isBoosted: false)
        XCTAssertFalse(controller.isBoosted)
        XCTAssertNil(controller.processTransition(dbfs: -50.0, duration: confirmAt1x - 0.010, baseSpeed: 1.0))
        XCTAssertEqual(controller.processTransition(dbfs: -50.0, duration: 0.010, baseSpeed: 1.0), true)

        // Cooldown is cleared by adopt, so silence after it boosts after the confirm time alone.
        XCTAssertEqual(controller.process(dbfs: -20.0, duration: 0.020, baseSpeed: 1.0), false) // starts cooldown
        controller.adopt(isBoosted: false)
        XCTAssertEqual(controller.process(dbfs: -50.0, duration: confirmAt1x, baseSpeed: 1.0), true)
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
        // 45 silent blocks (~960 ms) -> single true transition once the confirm time (760 ms at 1x) has elapsed.
        for _ in 0..<45 {
            let change = withAudioBufferList(channels: [silentBlock]) { list, count in
                controller.process(bufferList: list, frameCount: count, sampleRate: sampleRate, baseSpeed: 1.0)
            }
            if let change { transitions.append(change) }
        }
        XCTAssertEqual(transitions, [true])
        XCTAssertTrue(controller.isBoosted)

        // First speech block -> single immediate false transition.
        let speechChange = withAudioBufferList(channels: [speechBlock]) { list, count in
            controller.process(bufferList: list, frameCount: count, sampleRate: sampleRate, baseSpeed: 1.0)
        }
        XCTAssertEqual(speechChange, false)
        XCTAssertFalse(controller.isBoosted)

        // Rate-aware PCM overload emits zero transitions when no boost is worth making.
        var cappedController = SmartSpeedController()
        var cappedTransitions: [Bool] = []
        for _ in 0..<45 {
            let change = withAudioBufferList(channels: [silentBlock]) { list, count in
                cappedController.processTransition(
                    bufferList: list,
                    frameCount: count,
                    sampleRate: sampleRate,
                    baseSpeed: 2.0
                )
            }
            if let change { cappedTransitions.append(change) }
        }
        let cappedSpeech = withAudioBufferList(channels: [speechBlock]) { list, count in
            cappedController.processTransition(
                bufferList: list,
                frameCount: count,
                sampleRate: sampleRate,
                baseSpeed: 2.0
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
        lookAheadSeconds: Double = 1.0,
        bufferedSeconds: Double = .infinity,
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
            lookAheadSeconds: lookAheadSeconds,
            bufferedSeconds: bufferedSeconds,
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

    func testRatePolicyGuardsBoostEntryAndCapsTheBoostAt2x() {
        let boost = SmartSpeedTransition(generation: 5, isBoosted: true)

        // Active playback boosts to 1.8x at 1x, and to the 2x cap at 1.15x and 1.5x.
        XCTAssertEqual(
            SmartSpeedRatePolicy.decide(transition: boost, context: makePolicyContext(currentRate: 1.0, baseSpeed: 1.0)),
            SmartSpeedRatePolicy.Decision(nextBoosted: true, rateToApply: 1.8, playsImmediately: true)
        )
        XCTAssertEqual(
            SmartSpeedRatePolicy.decide(transition: boost, context: makePolicyContext(currentRate: 1.15, baseSpeed: 1.15)),
            SmartSpeedRatePolicy.Decision(nextBoosted: true, rateToApply: 2.0, playsImmediately: true)
        )
        XCTAssertEqual(
            SmartSpeedRatePolicy.decide(transition: boost, context: makePolicyContext(currentRate: 1.5, baseSpeed: 1.5)),
            SmartSpeedRatePolicy.Decision(nextBoosted: true, rateToApply: 2.0, playsImmediately: true)
        )

        // Already boosted: nothing to write.
        XCTAssertEqual(
            SmartSpeedRatePolicy.decide(transition: boost, context: makePolicyContext(currentRate: 2.0, baseSpeed: 1.15)),
            SmartSpeedRatePolicy.Decision(nextBoosted: true, rateToApply: nil)
        )

        XCTAssertEqual(
            SmartSpeedRatePolicy.decide(transition: boost, context: makePolicyContext(currentRate: 1.6, baseSpeed: 1.6)),
            SmartSpeedRatePolicy.Decision(nextBoosted: true, rateToApply: 2.0, playsImmediately: true)
        )

        // No boost where it would not raise the rate by at least 1.25 times.
        for baseSpeed: Float in [1.65, 2.0, 3.0] {
            XCTAssertEqual(
                SmartSpeedRatePolicy.decide(
                    transition: boost, context: makePolicyContext(currentRate: baseSpeed, baseSpeed: baseSpeed)
                ),
                SmartSpeedRatePolicy.Decision(nextBoosted: nil, rateToApply: nil)
            )
        }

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

    func testRatePolicyRefusesBoostWithoutLookAheadForTheLeadAndTheShortestBoost() {
        let boost = SmartSpeedTransition(generation: 5, isBoosted: true)
        // At 1.15x the boost is 2x: the lead and the shortest boost are 0.30 s of media each.
        let needed = SmartSpeedController.unboostLeadSeconds(baseSpeed: 1.15)
            + SmartSpeedController.minimumBoostSpanSeconds(baseSpeed: 1.15)
        XCTAssertEqual(needed, 0.60, accuracy: 1e-6)
        for lookAhead in [needed, needed + 0.001, 1.0] {
            XCTAssertEqual(
                SmartSpeedRatePolicy.decide(
                    transition: boost,
                    context: makePolicyContext(currentRate: 1.15, baseSpeed: 1.15, lookAheadSeconds: lookAhead)
                ),
                SmartSpeedRatePolicy.Decision(nextBoosted: true, rateToApply: 2.0, playsImmediately: true),
                "look-ahead \(lookAhead)"
            )
        }
        // The lead alone is not enough.
        let lead = SmartSpeedController.unboostLeadSeconds(baseSpeed: 1.15)
        for lookAhead in [needed - 0.001, lead, 0, -1, .nan, -.infinity] {
            XCTAssertEqual(
                SmartSpeedRatePolicy.decide(
                    transition: boost,
                    context: makePolicyContext(currentRate: 1.15, baseSpeed: 1.15, lookAheadSeconds: lookAhead)
                ),
                SmartSpeedRatePolicy.Decision(nextBoosted: nil, rateToApply: nil, refused: .lookAhead),
                "look-ahead \(lookAhead)"
            )
        }
    }

    func testRatePolicyRefusesBoostOnAStreamWithLittleLoaded() {
        let boost = SmartSpeedTransition(generation: 5, isBoosted: true)
        XCTAssertEqual(
            SmartSpeedRatePolicy.decide(
                transition: boost,
                context: makePolicyContext(bufferedSeconds: SmartSpeedRatePolicy.minimumBufferedSeconds)
            ),
            SmartSpeedRatePolicy.Decision(nextBoosted: true, rateToApply: 1.8, playsImmediately: true)
        )
        for buffered in [9.9, 0, .nan] {
            XCTAssertEqual(
                SmartSpeedRatePolicy.decide(transition: boost, context: makePolicyContext(bufferedSeconds: buffered)),
                SmartSpeedRatePolicy.Decision(nextBoosted: nil, rateToApply: nil, refused: .buffer),
                "buffered \(buffered)"
            )
        }

        // Neither guard holds back the end of a boost.
        let snapBack = SmartSpeedTransition(generation: 5, isBoosted: false)
        XCTAssertEqual(
            SmartSpeedRatePolicy.decide(
                transition: snapBack,
                context: makePolicyContext(currentRate: 1.8, lookAheadSeconds: .nan, bufferedSeconds: 0)
            ),
            SmartSpeedRatePolicy.Decision(nextBoosted: false, rateToApply: 1.0, playsImmediately: true)
        )
    }

    func testRatePolicySnapBackRestoresBaseRateOnStallAndNeverStartsPausedOrInterruptedPlayer() {
        let snapBack = SmartSpeedTransition(generation: 5, isBoosted: false)

        // Normal speech snap-back while playing at 1.8x restores 1.0x.
        XCTAssertEqual(
            SmartSpeedRatePolicy.decide(transition: snapBack, context: makePolicyContext(status: .playing, currentRate: 1.8, baseSpeed: 1.0)),
            SmartSpeedRatePolicy.Decision(nextBoosted: false, rateToApply: 1.0, playsImmediately: true)
        )

        // Critical bug fix: if playback briefly stalled (.waiting) while boosted, speech onset must STILL
        // clear isSmartSpeedBoosted and restore baseSpeed so playback never resumes stuck at 1.8x. Not
        // immediately: a player really out of audio is not made to play.
        XCTAssertEqual(
            SmartSpeedRatePolicy.decide(transition: snapBack, context: makePolicyContext(status: .waiting, currentRate: 1.8, baseSpeed: 1.0)),
            SmartSpeedRatePolicy.Decision(nextBoosted: false, rateToApply: 1.0, playsImmediately: false)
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
