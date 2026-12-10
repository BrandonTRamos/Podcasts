import Foundation
import XCTest

final class SmartSpeedScheduleTests: XCTestCase {
    private func enter(_ mediaTime: Double?, generation: Int = 1) -> SmartSpeedTransition {
        SmartSpeedTransition(generation: generation, isBoosted: true, mediaTime: mediaTime)
    }

    private func leave(_ mediaTime: Double?, generation: Int = 1) -> SmartSpeedTransition {
        SmartSpeedTransition(generation: generation, isBoosted: false, mediaTime: mediaTime)
    }

    func testEmptyScheduleHasNothingDue() {
        var schedule = SmartSpeedSchedule()
        XCTAssertTrue(schedule.isEmpty)
        XCTAssertNil(schedule.nextDueTime)
        XCTAssertNil(schedule.takeDue(at: 1_000))
    }

    func testTransitionsAreHandedOutInMediaTimeOrderAndNothingBeforeTheirTime() {
        var schedule = SmartSpeedSchedule()
        schedule.add(enter(10.0))
        schedule.add(leave(11.0))
        schedule.add(enter(12.0))

        XCTAssertEqual(schedule.nextDueTime, 10.0)
        XCTAssertNil(schedule.takeDue(at: 9.999))
        XCTAssertEqual(schedule.takeDue(at: 10.0), enter(10.0))
        XCTAssertNil(schedule.takeDue(at: 10.5))

        XCTAssertEqual(schedule.nextDueTime!, 11.0 - SmartSpeedSchedule.unboostLeadSeconds, accuracy: 1e-9)
        XCTAssertEqual(schedule.takeDue(at: 11.0), leave(11.0))
        XCTAssertEqual(schedule.nextDueTime, 12.0)
        XCTAssertEqual(schedule.takeDue(at: 12.5), enter(12.0))
        XCTAssertTrue(schedule.isEmpty)
        XCTAssertNil(schedule.nextDueTime)
    }

    func testTakeDueReturnsOnlyTheLastOfEveryDueTransition() {
        var schedule = SmartSpeedSchedule()
        schedule.add(enter(10.0))
        schedule.add(leave(11.0))
        schedule.add(enter(12.0))
        schedule.add(leave(13.0))

        XCTAssertEqual(schedule.takeDue(at: 12.1), enter(12.0))
        XCTAssertEqual(schedule.takeDue(at: 20.0), leave(13.0))
        XCTAssertTrue(schedule.isEmpty)
        XCTAssertNil(schedule.takeDue(at: 30.0))
    }

    func testNewTransitionReplacesPendingOnesAtOrAfterItsTime() {
        var schedule = SmartSpeedSchedule()
        schedule.add(enter(10.0))
        schedule.add(leave(11.0))
        schedule.add(enter(12.0))

        // Reported again after a flush: the tap's newer knowledge from 11.0 on.
        schedule.add(leave(11.0))
        XCTAssertEqual(schedule.takeDue(at: 10.0), enter(10.0))
        XCTAssertEqual(schedule.takeDue(at: 11.0), leave(11.0))
        XCTAssertTrue(schedule.isEmpty)
    }

    func testEarlierTransitionDropsEveryLaterPendingOne() {
        var schedule = SmartSpeedSchedule()
        schedule.add(enter(10.0))
        schedule.add(leave(11.0))

        schedule.add(enter(9.0))
        XCTAssertEqual(schedule.nextDueTime, 9.0)
        XCTAssertEqual(schedule.takeDue(at: 100.0), enter(9.0))
        XCTAssertTrue(schedule.isEmpty)
    }

    func testTransitionWithoutMediaTimeIsDueAtOnceAndReplacesAllPending() {
        var schedule = SmartSpeedSchedule()
        schedule.add(enter(10.0))
        schedule.add(leave(11.0))

        schedule.add(leave(nil))
        XCTAssertEqual(schedule.nextDueTime, -Double.infinity)
        XCTAssertEqual(schedule.takeDue(at: 0.0), leave(nil))
        XCTAssertTrue(schedule.isEmpty)
    }

    func testTransitionWithoutMediaTimeIsDueEvenWithoutAPlayhead() {
        var schedule = SmartSpeedSchedule()
        schedule.add(enter(nil))
        XCTAssertEqual(schedule.takeDue(at: .nan), enter(nil))
    }

    func testTransitionWithoutMediaTimeStaysAheadOfLaterTimedOnes() {
        var schedule = SmartSpeedSchedule()
        schedule.add(enter(nil))
        schedule.add(leave(11.0))

        XCTAssertEqual(schedule.takeDue(at: 5.0), enter(nil))
        XCTAssertNil(schedule.takeDue(at: 10.9))
        XCTAssertEqual(schedule.takeDue(at: 11.0), leave(11.0))
    }

    func testNonFiniteMediaTimeIsTreatedAsUnknown() {
        for time in [Double.nan, .infinity, -.infinity] {
            var schedule = SmartSpeedSchedule()
            schedule.add(enter(10.0))
            schedule.add(leave(time))
            XCTAssertEqual(schedule.nextDueTime, -Double.infinity)
            // Compared by field: a transition holding NaN is never equal to itself.
            let taken = schedule.takeDue(at: 0.0)
            XCTAssertEqual(taken?.isBoosted, false)
            XCTAssertEqual(taken?.generation, 1)
            XCTAssertTrue(schedule.isEmpty)
        }
    }

    func testNoPlayheadReachesNoTimedTransition() {
        var schedule = SmartSpeedSchedule()
        schedule.add(enter(10.0))
        XCTAssertNil(schedule.takeDue(at: .nan))
        XCTAssertFalse(schedule.isEmpty)
    }

    func testLeavingBoostIsDueTheLeadEarlyAndEnteringExactlyOnTime() {
        var schedule = SmartSpeedSchedule()
        schedule.add(enter(10.0))
        XCTAssertNil(schedule.takeDue(at: 10.0 - SmartSpeedSchedule.unboostLeadSeconds))
        XCTAssertEqual(schedule.takeDue(at: 10.0), enter(10.0))

        schedule.add(leave(12.0))
        XCTAssertNil(schedule.takeDue(at: 11.9))
        XCTAssertEqual(schedule.takeDue(at: 11.951), leave(12.0))
    }

    func testShortBoostStillPendingIsCancelledWithItsLeave() {
        var schedule = SmartSpeedSchedule()
        schedule.add(enter(10.0))
        schedule.add(leave(10.29))

        XCTAssertTrue(schedule.isEmpty)
        XCTAssertNil(schedule.nextDueTime)
        XCTAssertNil(schedule.takeDue(at: 20.0))
    }

    func testShortBoostCancellationKeepsEarlierPendingTransitions() {
        var schedule = SmartSpeedSchedule()
        schedule.add(enter(10.0))
        schedule.add(leave(11.0))
        schedule.add(enter(12.0))
        schedule.add(leave(12.1))

        XCTAssertEqual(schedule.takeDue(at: 10.0), enter(10.0))
        XCTAssertEqual(schedule.takeDue(at: 20.0), leave(11.0))
        XCTAssertTrue(schedule.isEmpty)
    }

    func testBoostOfAtLeastTheMinimumSpanIsKept() {
        var schedule = SmartSpeedSchedule()
        schedule.add(enter(10.0))
        schedule.add(leave(10.0 + SmartSpeedSchedule.minimumBoostSpanSeconds))

        XCTAssertEqual(schedule.takeDue(at: 10.0), enter(10.0))
        XCTAssertEqual(schedule.takeDue(at: 10.3), leave(10.0 + SmartSpeedSchedule.minimumBoostSpanSeconds))
    }

    func testShortBoostAlreadyTakenAsDueIsNotCancelled() {
        var schedule = SmartSpeedSchedule()
        schedule.add(enter(10.0))
        XCTAssertEqual(schedule.takeDue(at: 10.0), enter(10.0))

        schedule.add(leave(10.1))
        XCTAssertFalse(schedule.isEmpty)
        XCTAssertEqual(schedule.takeDue(at: 10.1), leave(10.1))
    }

    func testEnterReportedAgainWhileBoostedDoesNotCancelTheLeave() {
        var schedule = SmartSpeedSchedule()
        schedule.add(enter(10.0))
        XCTAssertEqual(schedule.takeDue(at: 10.0), enter(10.0))

        // After a flush the tap reports the boost again, then speech just after it.
        schedule.add(enter(10.2))
        schedule.add(leave(10.3))
        XCTAssertEqual(schedule.takeDue(at: 20.0), leave(10.3))
    }

    func testShortBoostWithUnknownStartIsNotCancelled() {
        var schedule = SmartSpeedSchedule()
        schedule.add(enter(nil))
        schedule.add(leave(0.1))

        XCTAssertEqual(schedule.takeDue(at: 0.0), enter(nil))
        XCTAssertEqual(schedule.takeDue(at: 0.1), leave(0.1))
    }

    func testClearDropsEverythingPendingAndTheTakenState() {
        var schedule = SmartSpeedSchedule()
        schedule.add(enter(10.0))
        XCTAssertEqual(schedule.takeDue(at: 10.0), enter(10.0))
        schedule.add(leave(11.0))
        schedule.add(enter(12.0))

        schedule.clear()
        XCTAssertTrue(schedule.isEmpty)
        XCTAssertNil(schedule.nextDueTime)
        XCTAssertNil(schedule.takeDue(at: 100.0))

        // Not boosted any more, so a short boost is cancelled again.
        schedule.add(enter(20.0))
        schedule.add(leave(20.1))
        XCTAssertTrue(schedule.isEmpty)
    }
}
