import AVFoundation
import CoreAudioTypes
import XCTest

/// At 1000 frames a second, so frames are milliseconds: windows of 20 frames, a guard of up to 20, the smallest pull
/// 2, the junction 5, and at 1x a head of 200.
final class SilenceTrimmerTests: XCTestCase {
    private let sampleRate = 1000.0

    /// Audio in which every sample says where in it it was: silence `i * 1e-7` (below -40 dBFS), speech
    /// `0.5 + i * 1e-6`. A second channel is the first negated.
    private final class Source {
        enum Behaviour: Equatable {
            case normal
            case empty
            case failing
            case outOfPlace
            case startsStream
            case shortBy(Int)
        }

        let channels: [[Float]]
        var cursor = 0
        var behaviour = Behaviour.normal
        /// The frames each extra pull asked for.
        var asked: [Int] = []

        init(_ segments: [(isSpeech: Bool, frames: Int)], channelCount: Int = 1) {
            var samples: [Float] = []
            for segment in segments {
                for _ in 0..<segment.frames {
                    let index = Double(samples.count)
                    samples.append(Float(segment.isSpeech ? 0.5 + index * 1e-6 : index * 1e-7))
                }
            }
            channels = channelCount == 2 ? [samples, samples.map { -$0 }] : [samples]
        }

        var remaining: Int { channels[0].count - cursor }

        func samples(_ range: Range<Int>) -> [Float] {
            Array(channels[0][range])
        }

        func take(_ count: Int) -> [[Float]] {
            let taken = min(count, remaining)
            defer { cursor += taken }
            return channels.map { Array($0[cursor..<cursor + taken]) }
        }

        func pull(into list: UnsafeMutablePointer<AudioBufferList>, wanted: Int) -> SilenceTrimmer.Pulled {
            asked.append(wanted)
            switch behaviour {
            case .failing:
                return SilenceTrimmer.Pulled(frames: 0, failed: true)
            case .empty:
                return SilenceTrimmer.Pulled(frames: 0)
            case .outOfPlace:
                return SilenceTrimmer.Pulled(frames: 0, isOutOfPlace: true)
            case .normal, .startsStream, .shortBy:
                break
            }
            var count = wanted
            if case .shortBy(let missing) = behaviour { count = max(0, wanted - missing) }
            let chunk = take(count)
            let buffers = UnsafeMutableAudioBufferListPointer(list)
            for (ch, samples) in chunk.enumerated() {
                guard let data = buffers[ch].mData else { continue }
                let destination = data.assumingMemoryBound(to: Float.self)
                for (i, sample) in samples.enumerated() { destination[i] = sample }
            }
            return SilenceTrimmer.Pulled(
                frames: chunk[0].count,
                startsStream: behaviour == .startsStream,
                endsStream: remaining == 0
            )
        }
    }

    /// Where in the source a sample was.
    private func index(of sample: Float) -> Int {
        let value = Double(abs(sample))
        return value >= 0.25 ? Int(((value - 0.5) / 1e-6).rounded()) : Int((value / 1e-7).rounded())
    }

    private func isSpeech(_ sample: Float) -> Bool {
        abs(sample) >= 0.25
    }

    private func prepared(channelCount: Int = 1, maxFrames: Int = 1024) -> SilenceTrimmer {
        let trimmer = SilenceTrimmer()
        trimmer.prepare(channelCount: channelCount, maxFrames: maxFrames, sampleRate: sampleRate)
        return trimmer
    }

    /// As the tap does: the next `frames` of `source` into a buffer, then trimmed, with extra pulls from `source`.
    private func trimNext(
        _ trimmer: SilenceTrimmer,
        _ source: Source,
        frames: Int = 500,
        speed: Float = 1
    ) -> (output: [[Float]], outcome: SilenceTrimmer.Outcome) {
        let first = source.take(frames)
        let count = first[0].count
        let list = AudioBufferList.allocate(maximumBuffers: first.count)
        defer { free(list.unsafeMutablePointer) }
        let storage = first.map { samples -> UnsafeMutablePointer<Float> in
            let pointer = UnsafeMutablePointer<Float>.allocate(capacity: max(samples.count, 1))
            pointer.initialize(repeating: 0, count: max(samples.count, 1))
            for (i, sample) in samples.enumerated() { pointer[i] = sample }
            return pointer
        }
        defer { storage.forEach { $0.deallocate() } }
        for (ch, pointer) in storage.enumerated() {
            list[ch] = AudioBuffer(
                mNumberChannels: 1,
                mDataByteSize: UInt32(count * MemoryLayout<Float>.size),
                mData: UnsafeMutableRawPointer(pointer)
            )
        }
        let outcome = trimmer.trim(
            bufferList: list.unsafeMutablePointer,
            frames: count,
            baseSpeed: speed
        ) { into, wanted in
            source.pull(into: into, wanted: wanted)
        }
        let output = storage.map { Array(UnsafeBufferPointer(start: $0, count: count)) }
        return (output, outcome)
    }

    func testSpeechIsLeftAsItWasWithNoPull() {
        let trimmer = prepared()
        let source = Source([(true, 2000)])
        for _ in 0..<3 {
            let start = source.cursor
            let (output, outcome) = trimNext(trimmer, source)
            XCTAssertEqual(output[0], source.samples(start..<start + 500))
            XCTAssertEqual(outcome, SilenceTrimmer.Outcome())
        }
        XCTAssertTrue(source.asked.isEmpty)
        XCTAssertEqual(trimmer.driftFrames, 0)
    }

    func testALongSilenceKeepsItsHeadAndDropsWhatWasPulledWithTheBufferFull() throws {
        let trimmer = prepared()
        let source = Source([(true, 100), (false, 5000), (true, 1000)])

        // Speech to 100, then the head to 300; droppable from there. Four pulls of the silence less the guard.
        let (first, firstOutcome) = trimNext(trimmer, source)
        XCTAssertEqual(source.asked, [180, 180, 180, 180])
        XCTAssertEqual(firstOutcome.pulls, 4)
        XCTAssertEqual(firstOutcome.droppedFrames, 720)
        XCTAssertEqual(firstOutcome.shortPulls, 0)
        XCTAssertEqual(first[0].count, 500)
        XCTAssertEqual(Array(first[0][0..<300]), source.samples(0..<300))
        // The rest is the last 200 frames taken, which go on into what comes next; the cut is smoothed over 5.
        XCTAssertEqual(first[0][305..<500].map(index(of:)), Array(1025..<1220))
        XCTAssertEqual(source.cursor, 1220)
        XCTAssertEqual(trimmer.driftFrames, 720)
        XCTAssertEqual(trimmer.driftSeconds, 0.72, accuracy: 1e-9)

        // All of the next buffer can go: twice its frames are pulled, in three pulls, the last cut to the budget.
        source.asked = []
        let lastBefore = first[0][499]
        let (second, secondOutcome) = trimNext(trimmer, source)
        XCTAssertEqual(source.asked, [480, 480, 40])
        XCTAssertEqual(secondOutcome.droppedFrames, 1000)
        XCTAssertEqual(second[0][5..<500].map(index(of:)), Array(2225..<2720))
        XCTAssertEqual(trimmer.driftFrames, 1720)
        // The cut is at the start, so it is smoothed from the last sample of the buffer before.
        let unsmoothed = source.samples(2220..<2221)[0]
        XCTAssertLessThanOrEqual(abs(second[0][0] - lastBefore), abs(unsmoothed - lastBefore) / 5 + 1e-9)
    }

    func testTheCutIsSmoothedSoItsStepIsAFifth() {
        let trimmer = prepared()
        let source = Source([(true, 100), (false, 5000)])
        let (output, _) = trimNext(trimmer, source)
        let before = output[0][299]
        let unsmoothed = source.samples(1020..<1021)[0]
        XCTAssertGreaterThan(abs(unsmoothed - before), 0)
        XCTAssertEqual(output[0][300], before + (unsmoothed - before) / 5, accuracy: 1e-9)
        XCTAssertLessThanOrEqual(abs(output[0][300] - before), abs(unsmoothed - before) / 5 + 1e-9)
        // Back to the source by the fifth sample.
        XCTAssertEqual(output[0][304], source.samples(1024..<1025)[0], accuracy: 1e-9)
    }

    func testNoSpeechIsEverDroppedAndEveryBufferIsFull() {
        let trimmer = prepared()
        let source = Source([(true, 100), (false, 5000), (true, 1000), (false, 700), (true, 300)])
        var speech: [Int] = []
        var silent = 0
        var dropped = 0
        var buffers = 0
        while source.remaining >= 500 {
            let (output, outcome) = trimNext(trimmer, source)
            XCTAssertEqual(output[0].count, 500)
            XCTAssertLessThanOrEqual(outcome.pulls, SilenceTrimmer.maxPullsPerBuffer)
            XCTAssertLessThanOrEqual(outcome.droppedFrames, 2 * 500)
            speech += output[0].filter(isSpeech).map(index(of:))
            silent += output[0].filter { !isSpeech($0) }.count
            dropped += outcome.droppedFrames
            buffers += 1
        }
        let expected = Array(0..<100) + Array(5100..<min(6100, source.cursor))
            + (source.cursor > 6800 ? Array(6800..<source.cursor) : [])
        XCTAssertEqual(speech, expected)
        XCTAssertGreaterThan(dropped, 0)
        XCTAssertEqual(dropped, source.cursor - 500 * buffers)
        XCTAssertEqual(trimmer.driftFrames, dropped)
        XCTAssertLessThan(silent, 5700)
    }

    func testTheHeadFollowsTheSpeed() {
        let trimmer = prepared()
        let source = Source([(true, 100), (false, 2000)])
        // At 1.5x the head is 0.3 s of media: droppable from 400.
        let (output, outcome) = trimNext(trimmer, source, speed: 1.5)
        XCTAssertEqual(source.asked, [80, 80, 80, 80])
        XCTAssertEqual(outcome.droppedFrames, 320)
        XCTAssertEqual(Array(output[0][0..<400]), source.samples(0..<400))
    }

    func testAShorterLastWindowCountsForItsOwnLength() {
        let trimmer = prepared()
        let source = Source([(true, 100), (false, 3000)])
        // 0.195 s of silence: nine windows and one of 15 frames. Not yet the head.
        let (_, firstOutcome) = trimNext(trimmer, source, frames: 295)
        XCTAssertEqual(firstOutcome.pulls, 0)
        // The next window ends the head; the one after it is the first that can go.
        let (output, _) = trimNext(trimmer, source)
        XCTAssertEqual(source.asked.first, 460)
        XCTAssertEqual(Array(output[0][0..<20]), source.samples(295..<315))
    }

    func testAPullThatFailsOrGivesNothingLeavesTheBufferAsItWasAndIsCountedUntilItGivesUp() {
        for behaviour in [Source.Behaviour.failing, .empty] {
            let trimmer = prepared()
            let source = Source([(false, 20000)])
            source.behaviour = behaviour
            for buffer in 1...SilenceTrimmer.failuresBeforeGivingUp {
                let start = source.cursor
                let (output, outcome) = trimNext(trimmer, source)
                XCTAssertEqual(output[0], source.samples(start..<start + 500), "\(behaviour) buffer \(buffer)")
                XCTAssertEqual(outcome.pulls, 1)
                XCTAssertEqual(outcome.shortPulls, 1)
                XCTAssertEqual(outcome.droppedFrames, 0)
                XCTAssertEqual(outcome.gaveUp, buffer == SilenceTrimmer.failuresBeforeGivingUp)
            }
            XCTAssertTrue(trimmer.hasGivenUp)
            let (_, afterGivingUp) = trimNext(trimmer, source)
            XCTAssertEqual(afterGivingUp.pulls, 0)

            // A pipeline that starts again is tried again.
            trimmer.restart()
            XCTAssertFalse(trimmer.hasGivenUp)
            let (_, tried) = trimNext(trimmer, source)
            XCTAssertEqual(tried.pulls, 1)
        }
    }

    func testAShortPullIsKeptAndCountedAndEndsTheBuffersPulls() {
        let trimmer = prepared()
        let source = Source([(false, 5000)])
        source.behaviour = .shortBy(30)
        let (output, outcome) = trimNext(trimmer, source)
        XCTAssertEqual(source.asked, [280])
        XCTAssertEqual(outcome.pulls, 1)
        XCTAssertEqual(outcome.shortPulls, 1)
        XCTAssertEqual(outcome.droppedFrames, 250)
        XCTAssertEqual(Array(output[0][0..<200]), source.samples(0..<200))
        XCTAssertEqual(output[0][205..<500].map(index(of:)), Array(455..<750))
        XCTAssertEqual(trimmer.driftFrames, 250)
    }

    func testAPullOutOfPlaceIsNotUsedAndStopsTrimmingAtOnce() {
        let trimmer = prepared()
        let source = Source([(false, 5000)])
        source.behaviour = .outOfPlace
        let (output, outcome) = trimNext(trimmer, source)
        XCTAssertEqual(output[0], source.samples(0..<500))
        XCTAssertEqual(outcome.pulls, 1)
        XCTAssertEqual(outcome.shortPulls, 1)
        XCTAssertEqual(outcome.droppedFrames, 0)
        XCTAssertTrue(outcome.gaveUp)
        XCTAssertTrue(trimmer.hasGivenUp)

        source.behaviour = .normal
        let (_, after) = trimNext(trimmer, source)
        XCTAssertEqual(after.pulls, 0)

        trimmer.restart()
        let (_, again) = trimNext(trimmer, source)
        XCTAssertGreaterThan(again.droppedFrames, 0)
    }

    func testASourceThatWentBackStopsTrimmingAndForgetsTheDrift() {
        let trimmer = prepared()
        let source = Source([(false, 5000)])
        _ = trimNext(trimmer, source)
        XCTAssertGreaterThan(trimmer.driftFrames, 0)

        trimmer.sourceWentBack()
        XCTAssertEqual(trimmer.driftFrames, 0)
        XCTAssertTrue(trimmer.hasGivenUp)
        let (_, after) = trimNext(trimmer, source)
        XCTAssertEqual(after.pulls, 0)

        trimmer.restart()
        XCTAssertFalse(trimmer.hasGivenUp)
    }

    func testPullsThatGiveSomeFramesNeverMakeItGiveUp() {
        let trimmer = prepared()
        let source = Source([(false, 20000)])
        source.behaviour = .shortBy(30)
        for _ in 0...SilenceTrimmer.failuresBeforeGivingUp {
            let (_, outcome) = trimNext(trimmer, source)
            XCTAssertEqual(outcome.shortPulls, 1)
            XCTAssertGreaterThan(outcome.droppedFrames, 0)
            XCTAssertFalse(outcome.gaveUp)
        }
        XCTAssertFalse(trimmer.hasGivenUp)
    }

    func testTrimmingStopsAtTheCapUntilThePipelineStartsAgain() {
        let trimmer = prepared()
        let source = Source([(false, 32000)])
        // 1000 frames a buffer: 20 buffers reach the 20 s cap exactly.
        for _ in 0..<20 {
            let (_, outcome) = trimNext(trimmer, source)
            XCTAssertEqual(outcome.droppedFrames, 1000)
        }
        XCTAssertEqual(trimmer.driftFrames, 20000)
        XCTAssertEqual(trimmer.driftSeconds, SilenceTrimmer.driftCapSeconds, accuracy: 1e-9)

        let start = source.cursor
        let (output, capped) = trimNext(trimmer, source)
        XCTAssertTrue(capped.capped)
        XCTAssertEqual(capped.pulls, 0)
        XCTAssertEqual(output[0], source.samples(start..<start + 500))

        trimmer.restart()
        XCTAssertEqual(trimmer.driftFrames, 0)
        let (_, again) = trimNext(trimmer, source)
        XCTAssertGreaterThan(again.droppedFrames, 0)
        XCTAssertFalse(again.capped)
    }

    func testAResetForgetsTheSilenceButKeepsTheDriftAndARestartClearsIt() {
        let trimmer = prepared()
        let source = Source([(true, 100), (false, 5000)])
        _ = trimNext(trimmer, source)
        XCTAssertEqual(trimmer.driftFrames, 720)

        // A pause or a speed change: the player's pipeline goes on, and its clock with it.
        trimmer.reset()
        XCTAssertEqual(trimmer.driftFrames, 720)
        // The silence is counted from nothing again, so its head is kept again: droppable from 200.
        source.asked = []
        let (output, outcome) = trimNext(trimmer, source)
        XCTAssertEqual(source.asked.first, 280)
        XCTAssertEqual(Array(output[0][0..<200]), source.samples(1220..<1420))
        XCTAssertEqual(trimmer.driftFrames, 720 + outcome.droppedFrames)

        trimmer.restart()
        XCTAssertEqual(trimmer.driftFrames, 0)
        XCTAssertEqual(trimmer.driftSeconds, 0)
    }

    func testAPullThatStartsTheStreamAgainEndsThePullsAndTheDrift() {
        let trimmer = prepared()
        let source = Source([(false, 5000)])
        source.behaviour = .startsStream
        let (output, outcome) = trimNext(trimmer, source)
        XCTAssertEqual(outcome.pulls, 1)
        XCTAssertTrue(outcome.startedStream)
        XCTAssertEqual(outcome.droppedFrames, 280)
        XCTAssertEqual(output[0].count, 500)
        XCTAssertEqual(trimmer.driftFrames, 0)
    }

    func testTheEndOfTheSourceEndsThePulls() {
        let trimmer = prepared()
        let source = Source([(false, 780)])
        let (output, outcome) = trimNext(trimmer, source)
        // The first pull takes the last 280 frames.
        XCTAssertEqual(source.asked, [280])
        XCTAssertEqual(outcome.pulls, 1)
        XCTAssertEqual(outcome.shortPulls, 0)
        XCTAssertTrue(outcome.endedStream)
        XCTAssertEqual(outcome.droppedFrames, 280)
        XCTAssertEqual(output[0].count, 500)
    }

    func testABufferLongerThanPreparedForIsLeftAlone() {
        let trimmer = prepared(maxFrames: 256)
        let source = Source([(false, 5000)])
        let (output, outcome) = trimNext(trimmer, source)
        XCTAssertEqual(outcome, SilenceTrimmer.Outcome())
        XCTAssertEqual(output[0], source.samples(0..<500))
        XCTAssertTrue(source.asked.isEmpty)
    }

    func testEveryChannelIsTrimmedAlike() {
        let trimmer = prepared(channelCount: 2)
        let source = Source([(true, 100), (false, 5000)], channelCount: 2)
        for _ in 0..<3 {
            let (output, outcome) = trimNext(trimmer, source)
            XCTAssertGreaterThan(outcome.droppedFrames, 0)
            XCTAssertEqual(output[1], output[0].map { -$0 })
        }
    }

    func testNothingIsTrimmedBeforeItIsPrepared() {
        let trimmer = SilenceTrimmer()
        let source = Source([(false, 5000)])
        let (output, outcome) = trimNext(trimmer, source)
        XCTAssertEqual(outcome, SilenceTrimmer.Outcome())
        XCTAssertEqual(output[0], source.samples(0..<500))
    }
}
