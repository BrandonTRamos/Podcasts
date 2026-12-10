import Foundation
import XCTest

final class SmartSpeedStatsTests: XCTestCase {
    private let start = Date(timeIntervalSince1970: 1_000_000)

    func testNothingToSayGivesNoLine() {
        var stats = SmartSpeedStats()
        XCTAssertNil(stats.take(at: start, rereads: 0, prepares: 0))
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

        let line = try XCTUnwrap(stats.take(at: start.addingTimeInterval(10), rereads: 3, prepares: 1))
        XCTAssertEqual(
            line.text,
            " boosts=2 refusedAhead=1 refusedBuffer=2 late=2 worstLate=0.30 watchdog=1 aheadMin=0.40 aheadMax=1.50"
                + " boosted=3.5 rereads=3 prepares=1"
        )
        XCTAssertNil(stats.take(at: start.addingTimeInterval(20), rereads: 3, prepares: 1))
    }

    func testTapCountsAreDifferencesSinceTheLastLine() throws {
        var stats = SmartSpeedStats()
        _ = stats.take(at: start, rereads: 5, prepares: 2)

        let line = try XCTUnwrap(stats.take(at: start, rereads: 7, prepares: 2))
        XCTAssertEqual(
            line.text,
            " boosts=0 refusedAhead=0 refusedBuffer=0 late=0 worstLate=0.00 watchdog=0 aheadMin=unknown"
                + " aheadMax=unknown"
                + " boosted=0.0 rereads=2 prepares=0"
        )
    }

    func testAWatchdogEndAloneIsWorthALine() throws {
        var stats = SmartSpeedStats()
        stats.watchdogEnded()
        let line = try XCTUnwrap(stats.take(at: start, rereads: 0, prepares: 0))
        XCTAssertTrue(line.text.contains(" watchdog=1 "), line.text)
        XCTAssertNil(stats.take(at: start, rereads: 0, prepares: 0))
    }

    func testALookAheadSampleAloneIsWorthALine() throws {
        var stats = SmartSpeedStats()
        stats.sampled(lookAhead: 0)
        let line = try XCTUnwrap(stats.take(at: start, rereads: 0, prepares: 0))
        XCTAssertTrue(line.text.contains(" aheadMin=0.00 aheadMax=0.00 "), line.text)
    }

    func testABoostStillOnIsSplitBetweenLines() throws {
        var stats = SmartSpeedStats()
        stats.boosted()
        stats.boosting(true, at: start)
        let first = try XCTUnwrap(stats.take(at: start.addingTimeInterval(1), rereads: 0, prepares: 0))
        XCTAssertTrue(first.text.contains(" boosted=1.0 "), first.text)

        // Boosted time alone is not a line.
        stats.boosting(false, at: start.addingTimeInterval(3))
        XCTAssertNil(stats.take(at: start.addingTimeInterval(4), rereads: 0, prepares: 0))

        stats.boosted()
        stats.boosting(true, at: start.addingTimeInterval(5))
        stats.boosting(true, at: start.addingTimeInterval(6))
        stats.boosting(false, at: start.addingTimeInterval(7))
        let second = try XCTUnwrap(stats.take(at: start.addingTimeInterval(8), rereads: 0, prepares: 0))
        XCTAssertTrue(second.text.contains(" boosts=1 "), second.text)
        XCTAssertTrue(second.text.contains(" boosted=2.0 "), second.text)
    }
}
