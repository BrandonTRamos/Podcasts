import Foundation
import XCTest

final class SmartSpeedStatsTests: XCTestCase {
    func testEmptyStretchProducesNoLine() {
        var stats = SmartSpeedStats()
        XCTAssertNil(stats.takeSummary())
        XCTAssertNil(stats.take())

        // Zero, negative, or non-finite trim inputs do not manufacture an empty stretch line.
        stats.recordTrim(trimmedFrames: 0, sampleRate: 48_000, cuts: 0)
        stats.recordTrim(trimmedFrames: -100, sampleRate: 48_000, cuts: -1)
        stats.recordTrim(seconds: 0, cuts: 0)
        stats.recordTrim(seconds: .nan, cuts: 0)
        stats.recordTrim(seconds: .infinity, cuts: 0)
        stats.recordTrim(seconds: -2.0, cuts: -3)
        XCTAssertNil(stats.take())
    }

    func testSampleBufferStretchFormatsAllFieldsAndResetsBetweenStretches() throws {
        var stats = SmartSpeedStats()
        stats.recordPlayed(engine: .sampleBuffer)
        // 48_000 frames @ 48 kHz = 1.00 s; 36_000 frames @ 48 kHz = 0.75 s -> 1.75 s total, 3 cuts.
        stats.recordTrim(trimmedFrames: 48_000, sampleRate: 48_000, cuts: 1)
        stats.recordTrim(trimmedFrames: 36_000, sampleRate: 48_000, cuts: 2)
        stats.recordTrim(seconds: 0.50, cuts: 1)
        stats.recordUnderrun()
        stats.recordAutoFlush()
        stats.recordAutoFlush()

        let summary = try XCTUnwrap(stats.takeSummary())
        XCTAssertEqual(summary.engine, .sampleBuffer)
        XCTAssertEqual(summary.trimmedSeconds, 2.25, accuracy: 1e-6)
        XCTAssertEqual(summary.cuts, 4)
        XCTAssertEqual(summary.underruns, 1)
        XCTAssertEqual(summary.autoFlushes, 2)
        XCTAssertEqual(summary.fallbacks, 0)
        XCTAssertEqual(
            summary.logDetails.text,
            " engine=sample-buffer trimmed=2.25 cuts=4 underruns=1 flushes=2 fallbacks=0"
        )

        // Taking the summary resets counters so an idle stretch emits nothing.
        XCTAssertNil(stats.takeSummary())
        XCTAssertNil(stats.take())

        // Next stretch starts cleanly from zero.
        stats.recordPlayed(engine: .sampleBuffer)
        stats.recordTrim(seconds: 0.40, cuts: 1)
        let next = try XCTUnwrap(stats.take())
        XCTAssertEqual(
            next.text,
            " engine=sample-buffer trimmed=0.40 cuts=1 underruns=0 flushes=0 fallbacks=0"
        )
    }

    func testSampleBufferPlayWithoutSilenceCutsStillEmitsConciseSummary() throws {
        var stats = SmartSpeedStats()
        stats.recordPlayed(engine: .sampleBuffer)

        let line = try XCTUnwrap(stats.take())
        XCTAssertEqual(
            line.text,
            " engine=sample-buffer trimmed=0.00 cuts=0 underruns=0 flushes=0 fallbacks=0"
        )
        XCTAssertNil(stats.take())
    }

    func testFallbackRecordsStandardEngineAndPreservesPriorStretchCounters() throws {
        // Upfront fallback (e.g. HLS URL before sample-buffer playback starts).
        var upfront = SmartSpeedStats()
        upfront.recordFallback()
        let upfrontLine = try XCTUnwrap(upfront.take())
        XCTAssertEqual(
            upfrontLine.text,
            " engine=standard trimmed=0.00 cuts=0 underruns=0 flushes=0 fallbacks=1"
        )
        XCTAssertNil(upfront.take())

        // Mid-stream fallback after partial sample-buffer activity preserves prior counters.
        var midStream = SmartSpeedStats()
        let partial = PlaybackEngineStretchSummary(
            engine: .sampleBuffer,
            trimmedSeconds: 1.35,
            cuts: 2,
            underruns: 1,
            autoFlushes: 1,
            fallbacks: 0
        )
        midStream.merge(partial)
        midStream.recordFallback()

        let merged = try XCTUnwrap(midStream.takeSummary())
        XCTAssertEqual(merged.engine, .standard)
        XCTAssertEqual(merged.trimmedSeconds, 1.35, accuracy: 1e-6)
        XCTAssertEqual(merged.cuts, 2)
        XCTAssertEqual(merged.underruns, 1)
        XCTAssertEqual(merged.autoFlushes, 1)
        XCTAssertEqual(merged.fallbacks, 1)
        XCTAssertEqual(
            merged.logDetails.text,
            " engine=standard trimmed=1.35 cuts=2 underruns=1 flushes=1 fallbacks=1"
        )
    }

    func testLogDetailsSanitizesNonFiniteAndNegativeValues() {
        let invalid = PlaybackEngineStretchSummary(
            engine: .sampleBuffer,
            trimmedSeconds: .nan,
            cuts: -5,
            underruns: -1,
            autoFlushes: -2,
            fallbacks: -3
        )
        XCTAssertEqual(
            invalid.logDetails.text,
            " engine=sample-buffer trimmed=0.00 cuts=0 underruns=0 flushes=0 fallbacks=0"
        )

        let negativeTrim = PlaybackEngineStretchSummary(
            engine: .standard,
            trimmedSeconds: -4.5,
            cuts: 0,
            underruns: 0,
            autoFlushes: 0,
            fallbacks: 1
        )
        XCTAssertEqual(
            negativeTrim.logDetails.text,
            " engine=standard trimmed=0.00 cuts=0 underruns=0 flushes=0 fallbacks=1"
        )
    }
}
