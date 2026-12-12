import Foundation
import XCTest

final class LookaheadSilenceTrimmerTests: XCTestCase {
    private let mono48k = PCMFormat(sampleRate: 48_000, channelCount: 1)
    private let stereo48k = PCMFormat(sampleRate: 48_000, channelCount: 2)

    private func sineSamples(frames: Int, dbfs: Double, frequency: Double = 1000, sampleRate: Double = 48_000, phaseOffset: Int = 0) -> [Float] {
        let rms = pow(10.0, dbfs / 20.0)
        let amplitude = Float(rms * sqrt(2.0))
        let step = 2.0 * Double.pi * frequency / sampleRate
        return (0..<frames).map { i in
            amplitude * Float(sin(step * Double(phaseOffset + i)))
        }
    }

    private func feedInChunks(
        trimmer: LookaheadSilenceTrimmer,
        channels: [[Float]],
        format: PCMFormat,
        chunkSize: Int = 4096,
        startFrame: Int64 = 0
    ) -> [TrimmedPCMBlock] {
        let total = channels[0].count
        var offset = 0
        var blocks: [TrimmedPCMBlock] = []
        while offset < total {
            let count = min(chunkSize, total - offset)
            let slice = channels.map { Array($0[offset..<(offset + count)]) }
            let chunk = PCMChunk(channels: slice, mediaStartFrame: startFrame + Int64(offset), format: format)
            blocks.append(contentsOf: trimmer.process(chunk))
            offset += count
        }
        blocks.append(contentsOf: trimmer.flush())
        return blocks
    }

    func testShortNaturalPausePassesThroughBitIdenticallyUntouched() {
        let trimmer = LookaheadSilenceTrimmer(format: mono48k, baseSpeed: 1.0)
        // 0.30 s speech -> 0.18 s silence (< 200 ms head at 1x) -> 0.30 s speech
        let speechA = sineSamples(frames: 14_400, dbfs: -20)
        let shortPause = [Float](repeating: 0, count: 8_640)
        let speechB = sineSamples(frames: 14_400, dbfs: -20, phaseOffset: 23_040)
        let full = speechA + shortPause + speechB

        let blocks = feedInChunks(trimmer: trimmer, channels: [full], format: mono48k, chunkSize: 1024)
        let emitted = blocks.flatMap { $0.channels[0] }
        let totalTrimmed = blocks.reduce(Int64(0)) { $0 + $1.trimmedFrames }
        let totalCuts = blocks.reduce(0) { $0 + $1.cutCount }

        XCTAssertEqual(totalTrimmed, 0)
        XCTAssertEqual(totalCuts, 0)
        XCTAssertEqual(emitted, full, "Brief pauses under 200 ms × baseSpeed must pass through bit-identically")
    }

    func testHeadSilenceScalesWithBaseSpeed() {
        // 0.20 s speech -> 0.36 s silence -> 0.20 s speech.
        // At 1.0x (head = 200 ms, guard = 20 ms -> 220 ms): trimmed.
        // At 2.0x (head = 400 ms, guard = 20 ms -> 420 ms): preserved completely untouched.
        let speechA = sineSamples(frames: 9_600, dbfs: -20)
        let pause = [Float](repeating: 0, count: 17_280) // 0.36 s
        let speechB = sineSamples(frames: 9_600, dbfs: -20, phaseOffset: 26_880)
        let full = speechA + pause + speechB

        let trimmer1x = LookaheadSilenceTrimmer(format: mono48k, baseSpeed: 1.0)
        let blocks1x = feedInChunks(trimmer: trimmer1x, channels: [full], format: mono48k)
        XCTAssertEqual(blocks1x.reduce(0) { $0 + $1.cutCount }, 1)
        let trimmed1x = blocks1x.reduce(Int64(0)) { $0 + $1.trimmedFrames }
        // Expected dropped: 0.36 - (0.20 + 0.02) = 0.14 s = 6720 frames
        XCTAssertEqual(trimmed1x, 6_720)

        let trimmer2x = LookaheadSilenceTrimmer(format: mono48k, baseSpeed: 2.0)
        let blocks2x = feedInChunks(trimmer: trimmer2x, channels: [full], format: mono48k)
        XCTAssertEqual(blocks2x.reduce(0) { $0 + $1.cutCount }, 0)
        XCTAssertEqual(blocks2x.reduce(Int64(0)) { $0 + $1.trimmedFrames }, 0)
        XCTAssertEqual(blocks2x.flatMap { $0.channels[0] }, full)
    }

    func testSustainedSilenceIsTrimmedWithZeroClippedSpeechAndExactFrameConservation() {
        let trimmer = LookaheadSilenceTrimmer(format: mono48k, baseSpeed: 1.0)
        // 0.40 s speech -> 1.50 s silence -> 0.40 s speech -> 2.00 s silence -> 0.30 s speech
        let speech1 = sineSamples(frames: 19_200, dbfs: -18, frequency: 800)
        let silence1 = [Float](repeating: 0, count: 72_000) // 1.50 s -> keep 0.22 s (10560), drop 1.28 s (61440)
        let speech2 = sineSamples(frames: 19_200, dbfs: -18, frequency: 1200)
        let silence2 = [Float](repeating: 0, count: 96_000) // 2.00 s -> keep 0.22 s (10560), drop 1.78 s (85440)
        let speech3 = sineSamples(frames: 14_400, dbfs: -18, frequency: 1600)
        let full = speech1 + silence1 + speech2 + silence2 + speech3

        let blocks = feedInChunks(trimmer: trimmer, channels: [full], format: mono48k, chunkSize: 2048)

        let emittedFrames = blocks.reduce(Int64(0)) { $0 + Int64($1.frameCount) }
        let trimmedFrames = blocks.reduce(Int64(0)) { $0 + $1.trimmedFrames }
        let consumedFrames = blocks.reduce(Int64(0)) { $0 + $1.sourceFramesConsumed }
        let cuts = blocks.reduce(0) { $0 + $1.cutCount }

        XCTAssertEqual(cuts, 2)
        XCTAssertEqual(trimmedFrames, 61_440 + 85_440)
        XCTAssertEqual(emittedFrames + trimmedFrames, Int64(full.count))
        XCTAssertEqual(consumedFrames, Int64(full.count))

        // Verify EVERY speech sample from speech1, speech2, and speech3 is preserved bit-identically at its exact mapped frame.
        func sampleAtMediaFrame(_ target: Int64) -> Float? {
            for block in blocks {
                if target >= block.mediaStartFrame && target < block.mediaEndFrame {
                    return block.channels[0][Int(target - block.mediaStartFrame)]
                }
            }
            return nil
        }

        let speech2Start = Int64(speech1.count + silence1.count)
        for i in 0..<speech2.count {
            XCTAssertEqual(sampleAtMediaFrame(speech2Start + Int64(i)), speech2[i], "Speech2 frame \(i) must be bit-identical")
        }
        let speech3Start = speech2Start + Int64(speech2.count + silence2.count)
        for i in 0..<speech3.count {
            XCTAssertEqual(sampleAtMediaFrame(speech3Start + Int64(i)), speech3[i], "Speech3 frame \(i) must be bit-identical")
        }

        // Verify the 20 ms pre-speech guard immediately before speech2 is preserved intact.
        let guardFrames = Int64(960)
        for offset in 1...guardFrames {
            XCTAssertNotNil(sampleAtMediaFrame(speech2Start - offset), "Pre-speech guard must be preserved")
        }
    }

    func testCrossfadeProducesSmoothSpliceWithoutFullScaleDiscontinuityInStereo() {
        let trimmer = LookaheadSilenceTrimmer(format: stereo48k, baseSpeed: 1.0)
        // Use non-zero quiet room tone (-44 dBFS, below -40 dBFS silence threshold) with opposite polarities
        // on the first half vs second half of the silence to stress-test crossfade continuity on both L and R.
        let speech = sineSamples(frames: 9_600, dbfs: -18)
        let quietPos = Float(pow(10.0, -44.0 / 20.0)) // ~+0.0063
        let quietNeg = -quietPos                      // ~-0.0063 (full step would be 0.0126 without crossfade)
        let halfSilenceFrames = 24_000 // 0.50 s each -> 1.00 s total silence
        let leftSilence = [Float](repeating: quietPos, count: halfSilenceFrames)
            + [Float](repeating: quietNeg, count: halfSilenceFrames)
        let rightSilence = [Float](repeating: quietNeg, count: halfSilenceFrames)
            + [Float](repeating: quietPos, count: halfSilenceFrames)

        let left = speech + leftSilence + speech
        let right = speech + rightSilence + speech

        let blocks = feedInChunks(trimmer: trimmer, channels: [left, right], format: stereo48k, chunkSize: 4096)
        XCTAssertEqual(blocks.reduce(0) { $0 + $1.cutCount }, 1)

        // Stitch emitted stereo output and measure max sample-to-sample jump across the silence region.
        let outL = blocks.flatMap { $0.channels[0] }
        let outR = blocks.flatMap { $0.channels[1] }
        XCTAssertEqual(outL.count, outR.count)

        let silenceRegionStart = speech.count
        let silenceRegionEnd = outL.count - speech.count
        var maxStepL: Float = 0
        var maxStepR: Float = 0
        for i in (silenceRegionStart + 1)..<silenceRegionEnd {
            maxStepL = max(maxStepL, abs(outL[i] - outL[i - 1]))
            maxStepR = max(maxStepR, abs(outR[i] - outR[i - 1]))
        }
        let rawStep = abs(quietPos - quietNeg)
        // An 8 ms cosine crossfade (384 samples) reduces the step by > 100x compared to a hard splice.
        XCTAssertLessThan(maxStepL, rawStep * 0.05, "Left channel splice must be smoothly crossfaded")
        XCTAssertLessThan(maxStepR, rawStep * 0.05, "Right channel splice must be smoothly crossfaded")
    }

    func testHysteresisKeepsStateBetweenMinus40AndMinus35Dbfs() {
        let trimmer = LookaheadSilenceTrimmer(format: mono48k, baseSpeed: 1.0)
        // Enter silence at -50 dBFS for 0.50 s, then stay at -37 dBFS (inside hysteresis band) for 0.50 s,
        // then return to speech at -20 dBFS for 0.30 s.
        // Because -37 dBFS is below -35 dBFS speech exit, it remains silent and gets trimmed.
        let speech = sineSamples(frames: 9_600, dbfs: -20)
        let deepSilence = sineSamples(frames: 24_000, dbfs: -50)
        let hysteresisBand = sineSamples(frames: 24_000, dbfs: -37)
        let full = speech + deepSilence + hysteresisBand + speech

        let blocks = feedInChunks(trimmer: trimmer, channels: [full], format: mono48k)
        XCTAssertEqual(blocks.reduce(0) { $0 + $1.cutCount }, 1)
        let trimmed = blocks.reduce(Int64(0)) { $0 + $1.trimmedFrames }
        // 1.0 s combined silence -> keeps 0.22 s (10560), trims 0.78 s (37440)
        XCTAssertEqual(trimmed, 37_440)
    }

    func testNoArtificialDriftCapOverLongSilences() {
        let trimmer = LookaheadSilenceTrimmer(format: mono48k, baseSpeed: 1.0)
        // 30 seconds of silence (exceeds legacy 20 s drift cap!) between two short speech bursts.
        let speech = sineSamples(frames: 9_600, dbfs: -20)
        let longSilence = [Float](repeating: 0, count: 48_000 * 30)
        let full = speech + longSilence + speech

        let blocks = feedInChunks(trimmer: trimmer, channels: [full], format: mono48k, chunkSize: 4096)
        let trimmedSeconds = Double(blocks.reduce(Int64(0)) { $0 + $1.trimmedFrames }) / 48_000.0
        XCTAssertEqual(trimmedSeconds, 29.78, accuracy: 0.001, "Trimmer must have no artificial drift cap")
    }

    func testFlushTrimsLongTrailingSilenceAndPreservesPartialFinalSpeechWindow() {
        let trimmer = LookaheadSilenceTrimmer(format: mono48k, baseSpeed: 1.0)
        // 0.20 s speech + 1.00 s trailing silence
        let speech = sineSamples(frames: 9_600, dbfs: -20)
        let trailingSilence = [Float](repeating: 0, count: 48_000)
        let full = speech + trailingSilence

        let blocks = feedInChunks(trimmer: trimmer, channels: [full], format: mono48k)
        let emittedFrames = blocks.reduce(Int64(0)) { $0 + Int64($1.frameCount) }
        let trimmedFrames = blocks.reduce(Int64(0)) { $0 + $1.trimmedFrames }
        XCTAssertEqual(emittedFrames + trimmedFrames, Int64(full.count))
        // Keeps 0.20 s speech + 0.20 s trailing head silence = 0.40 s (19200 frames); trims 0.80 s (38400 frames).
        XCTAssertEqual(emittedFrames, 19_200)
        XCTAssertEqual(trimmedFrames, 38_400)

        // Now verify a short partial (< 20 ms) speech tail at EOF is never lost.
        trimmer.reset()
        let partialSpeech = sineSamples(frames: 9_600 + 300, dbfs: -20)
        let partialBlocks = feedInChunks(trimmer: trimmer, channels: [partialSpeech], format: mono48k, chunkSize: 1024)
        XCTAssertEqual(partialBlocks.flatMap { $0.channels[0] }, partialSpeech)
    }

    func testChangingSpeedDuringACutPreservesTheCommittedHeadAndExactSpeechPosition() throws {
        let trimmer = LookaheadSilenceTrimmer(format: mono48k)
        let silence = [Float](repeating: 0, count: 24_000)
        let speech = [Float](repeating: 0.25, count: 960)
        var blocks = trimmer.process(PCMChunk(channels: [silence], mediaStartFrame: 123, format: mono48k))
        trimmer.setBaseSpeed(2)
        blocks += trimmer.process(PCMChunk(channels: [speech], mediaStartFrame: 24_123, format: mono48k))
        blocks += trimmer.flush()

        // The first 200 ms and the last 20 ms of the pause survive even though speed is now 2x.
        XCTAssertEqual(blocks.map(\.trimmedFrames), [0, 13_440])
        XCTAssertEqual(blocks.reduce(0) { $0 + $1.sourceFramesConsumed }, 24_960)
        let last = try XCTUnwrap(blocks.last)
        XCTAssertEqual(last.mediaEndFrame, 25_083)
        XCTAssertEqual(Array(last.channels[0].suffix(speech.count)), speech)
    }

    func testResetClearsSilenceStateCleanlyForSeeking() {
        let trimmer = LookaheadSilenceTrimmer(format: mono48k, baseSpeed: 1.0)
        // Enter a sustained silence without finishing it.
        let silence = PCMChunk(
            channels: [[Float](repeating: 0, count: 48_000)],
            mediaStartFrame: 0,
            format: mono48k
        )
        _ = trimmer.process(silence)

        // Seek -> reset, then feed fresh speech starting at frame 480_000 (10.0 s).
        trimmer.reset()
        let speech = sineSamples(frames: 9_600, dbfs: -20)
        let postSeek = PCMChunk(channels: [speech], mediaStartFrame: 480_000, format: mono48k)
        let blocks = trimmer.process(postSeek) + trimmer.flush()

        XCTAssertEqual(blocks.count, 1)
        XCTAssertEqual(blocks[0].mediaStartFrame, 480_000)
        XCTAssertEqual(blocks[0].channels[0], speech)
        XCTAssertEqual(blocks[0].trimmedFrames, 0)
        XCTAssertEqual(blocks[0].cutCount, 0)
    }
}
