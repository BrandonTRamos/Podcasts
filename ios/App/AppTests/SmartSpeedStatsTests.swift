import Foundation
import XCTest

final class SmartSpeedStatsTests: XCTestCase {
    private let start = Date(timeIntervalSince1970: 1_000_000)

    func testNothingToSayGivesNoLine() {
        var stats = SmartSpeedStats()
        XCTAssertNil(stats.take(at: start, tap: .init()))
    }

    func testCountsEverythingSinceTheLastLineThenStartsAgain() throws {
        var stats = SmartSpeedStats()
        stats.boosting(true, at: start)
        stats.boosted()
        stats.boosting(false, at: start.addingTimeInterval(2.5))
        stats.boosted()
        stats.boosting(true, at: start.addingTimeInterval(4))
        stats.boosting(false, at: start.addingTimeInterval(5))
        stats.refused(.lookAhead)
        stats.refused(.buffer)
        stats.refused(.buffer)
        stats.left(lateBy: 0.12)
        stats.left(lateBy: 0.3)
        // On time, or not a number: not late.
        stats.left(lateBy: 0)
        stats.left(lateBy: -0.1)
        stats.left(lateBy: .nan)
        stats.watchdogEnded()
        stats.sampled(lookAhead: 0.4)
        stats.sampled(lookAhead: 1.5)
        stats.sampled(lookAhead: 0.9)
        // Not the tap reading ahead of what plays.
        for ignored in [Double.nan, .infinity, -0.2, 61] {
            stats.sampled(lookAhead: ignored)
        }

        let line = try XCTUnwrap(stats.take(at: start.addingTimeInterval(10), tap: .init(rereads: 3, prepares: 1)))
        XCTAssertEqual(
            line.text,
            " boosts=2 refusedAhead=1 refusedBuffer=2 late=2 worstLate=0.30 watchdog=1 aheadMin=0.40 aheadMax=1.50"
                + " boosted=3.5 rereads=3 prepares=1 waits=0 waited=0.00 gapIn=0.00 gapOut=0.00 gapWorst=unknown"
                + " trims=0 trimmed=0.00 pulls=0 short=0 gaveUp=0 capped=0 drift=0.00 buffer=0 rewinds=0"
        )
        XCTAssertNil(stats.take(at: start.addingTimeInterval(20), tap: .init(rereads: 3, prepares: 1)))
    }

    func testTapCountsAreDifferencesSinceTheLastLine() throws {
        var stats = SmartSpeedStats()
        _ = stats.take(at: start, tap: .init(rereads: 5, prepares: 2))

        let line = try XCTUnwrap(stats.take(at: start, tap: .init(rereads: 7, prepares: 2)))
        XCTAssertEqual(
            line.text,
            " boosts=0 refusedAhead=0 refusedBuffer=0 late=0 worstLate=0.00 watchdog=0 aheadMin=unknown"
                + " aheadMax=unknown"
                + " boosted=0.0 rereads=2 prepares=0 waits=0 waited=0.00 gapIn=0.00 gapOut=0.00 gapWorst=unknown"
                + " trims=0 trimmed=0.00 pulls=0 short=0 gaveUp=0 capped=0 drift=0.00 buffer=0 rewinds=0"
        )
    }

    func testAWatchdogEndAloneIsWorthALine() throws {
        var stats = SmartSpeedStats()
        stats.watchdogEnded()
        let line = try XCTUnwrap(stats.take(at: start, tap: .init()))
        XCTAssertTrue(line.text.contains(" watchdog=1 "), line.text)
        XCTAssertNil(stats.take(at: start, tap: .init()))
    }

    func testALookAheadSampleAloneIsWorthALine() throws {
        var stats = SmartSpeedStats()
        stats.sampled(lookAhead: 0)
        let line = try XCTUnwrap(stats.take(at: start, tap: .init()))
        XCTAssertTrue(line.text.contains(" aheadMin=0.00 aheadMax=0.00 "), line.text)
    }

    func testABoostStillOnIsSplitBetweenLines() throws {
        var stats = SmartSpeedStats()
        stats.boosted()
        stats.boosting(true, at: start)
        let first = try XCTUnwrap(stats.take(at: start.addingTimeInterval(1), tap: .init()))
        XCTAssertTrue(first.text.contains(" boosted=1.0 "), first.text)

        // Boosted time alone is not a line.
        stats.boosting(false, at: start.addingTimeInterval(3))
        XCTAssertNil(stats.take(at: start.addingTimeInterval(4), tap: .init()))

        stats.boosted()
        stats.boosting(true, at: start.addingTimeInterval(5))
        stats.boosting(true, at: start.addingTimeInterval(6))
        stats.boosting(false, at: start.addingTimeInterval(7))
        let second = try XCTUnwrap(stats.take(at: start.addingTimeInterval(8), tap: .init()))
        XCTAssertTrue(second.text.contains(" boosts=1 "), second.text)
        XCTAssertTrue(second.text.contains(" boosted=2.0 "), second.text)
    }

    /// Exact in a `Date`, unlike `start`, for times to two decimals.
    private let zero = Date(timeIntervalSinceReferenceDate: 0)

    private func at(_ seconds: TimeInterval) -> Date {
        zero.addingTimeInterval(seconds)
    }

    func testWaitsAfterARateChangeAreCountedAndTimedUntilItPlays() throws {
        var stats = SmartSpeedStats()
        stats.boosted()
        // With no rate change before it, a wait is not Smart Speed's.
        stats.statusChanged(isWaiting: true, isPlaying: false, at: at(0))
        stats.statusChanged(isWaiting: false, isPlaying: true, at: at(0.1))

        stats.rateChanged(at: at(1), playhead: 10, rate: 2, isBoost: true)
        stats.statusChanged(isWaiting: true, isPlaying: false, at: at(1.2))
        stats.statusChanged(isWaiting: true, isPlaying: false, at: at(1.25))
        stats.statusChanged(isWaiting: false, isPlaying: true, at: at(1.33))

        // More than a second after the change.
        stats.statusChanged(isWaiting: true, isPlaying: false, at: at(2.5))
        stats.statusChanged(isWaiting: false, isPlaying: true, at: at(2.6))

        // Counted, but paused before it played: not timed.
        stats.rateChanged(at: at(3), playhead: 12, rate: 1.15, isBoost: false)
        stats.statusChanged(isWaiting: true, isPlaying: false, at: at(3.5))
        stats.statusChanged(isWaiting: false, isPlaying: false, at: at(4))

        // Smart Speed was cleared since its change.
        stats.rateChanged(at: at(5), playhead: 14, rate: 2, isBoost: true)
        stats.cancelRateChange()
        stats.statusChanged(isWaiting: true, isPlaying: false, at: at(5.1))
        stats.statusChanged(isWaiting: false, isPlaying: true, at: at(5.2))

        let line = try XCTUnwrap(stats.take(at: at(10), tap: .init()))
        // The gaps are measured at each change too, but are not what this is about.
        XCTAssertTrue(line.text.contains(" waits=2 waited=0.13 gapIn="), line.text)
    }

    func testEachRateChangeCostIsMeasuredAtTheNextChangeOrASettledTick() throws {
        var stats = SmartSpeedStats()
        stats.boosted()

        // Into a boost at 2x: 0.5 s later the media has moved on 0.84 s, which takes 0.42 s at 2x.
        stats.rateChanged(at: at(0), playhead: 10, rate: 2, isBoost: true)
        stats.played(at: at(0.3), playhead: 10.5) // too soon to have settled
        stats.played(at: at(0.5), playhead: 10.84)
        stats.played(at: at(1.0), playhead: 11.8) // measured already

        // Out of it at 1.15x, measured at the next change: 0.3 s for 0.3 s of media.
        stats.rateChanged(at: at(1.0), playhead: 11.8, rate: 1.15, isBoost: false)
        stats.rateChanged(at: at(1.3), playhead: 12.1, rate: 2, isBoost: true)
        // Cleared before it was measured.
        stats.cancelRateChange()
        stats.played(at: at(2), playhead: 99)

        // Too little time before the next change to measure by.
        stats.rateChanged(at: at(2), playhead: 13, rate: 1.15, isBoost: false)
        stats.rateChanged(at: at(2.05), playhead: 13.05, rate: 2, isBoost: true)
        // On time to the hundredth: no cost.
        stats.played(at: at(2.5), playhead: 13.95)
        // Not a number: not measured.
        stats.rateChanged(at: at(3), playhead: .nan, rate: 1.15, isBoost: false)
        stats.played(at: at(3.5), playhead: 14)

        let line = try XCTUnwrap(stats.take(at: at(10), tap: .init()))
        XCTAssertTrue(line.text.contains(" waits=0 waited=0.00 gapIn=0.08 gapOut=0.04 gapWorst=0.08 "), line.text)
    }

    func testWaitsAndGapsAloneAreNotWorthALine() {
        var stats = SmartSpeedStats()
        stats.rateChanged(at: at(0), playhead: 10, rate: 2, isBoost: true)
        stats.statusChanged(isWaiting: true, isPlaying: false, at: at(0.1))
        stats.statusChanged(isWaiting: false, isPlaying: true, at: at(0.2))
        stats.played(at: at(0.5), playhead: 10.6)
        XCTAssertNil(stats.take(at: at(1), tap: .init()))
    }

    func testTrimmingCountsAreDifferencesSinceTheLastLineAndTheDriftIsAsItIsNow() throws {
        var stats = SmartSpeedStats()
        let before = SmartSpeedStats.TapCounts(
            checks: 100, trims: 4, trimmedMicroseconds: 2_500_000, pulls: 9, shortPulls: 1, gaveUp: 0, capped: 2,
            drift: 2.5, bufferFrames: 4096
        )
        _ = stats.take(at: start, tap: before)

        var now = before
        now.checks = 300
        now.trims = 7
        now.trimmedMicroseconds = 4_250_000
        now.pulls = 15
        now.shortPulls = 9
        now.gaveUp = 1
        now.capped = 2
        now.drift = 1.75
        now.bufferFrames = 1024
        now.rewinds = 2
        let line = try XCTUnwrap(stats.take(at: start, tap: now))
        XCTAssertTrue(
            line.text.hasSuffix(" trims=3 trimmed=1.75 pulls=6 short=8 gaveUp=1 capped=0 drift=1.75 buffer=1024 rewinds=2"),
            line.text
        )
        // Nothing since, though the drift is left: no line.
        XCTAssertNil(stats.take(at: start, tap: now))
    }

    func testABufferGivenToTheTapAloneIsWorthALine() throws {
        var stats = SmartSpeedStats()
        let line = try XCTUnwrap(stats.take(at: start, tap: .init(checks: 1, bufferFrames: 2048)))
        // Nothing trimmed is to be seen too.
        XCTAssertTrue(
            line.text.hasSuffix(" trims=0 trimmed=0.00 pulls=0 short=0 gaveUp=0 capped=0 drift=0.00 buffer=2048 rewinds=0"),
            line.text
        )
    }
}
