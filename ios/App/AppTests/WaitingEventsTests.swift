import XCTest

final class WaitingEventsTests: XCTestCase {
    private let now = Date()

    func testTheHandlerWaitsUntilAllHasBeenDealtWith() {
        var events = WaitingEvents()
        var calls = 0
        XCTAssertTrue(events.given({ calls += 1 }, at: now).isEmpty)
        events.delivered(at: now + 1).forEach { $0() }
        XCTAssertEqual(calls, 1)
        XCTAssertTrue(events.delivered(at: now + 2).isEmpty)
    }

    func testTheHandlerIsCalledAtOnceIfItComesJustAfter() {
        var events = WaitingEvents()
        XCTAssertTrue(events.delivered(at: now).isEmpty)
        XCTAssertEqual(events.given({}, at: now + 1).count, 1)
        // That news has been used.
        XCTAssertTrue(events.given({}, at: now + 2).isEmpty)
    }

    func testOldNewsIsNotTakenToBeOfWhatANewHandlerIsFor() {
        var events = WaitingEvents()
        _ = events.delivered(at: now)
        XCTAssertTrue(events.given({}, at: now + 60).isEmpty)
        XCTAssertEqual(events.delivered(at: now + 61).count, 1)
    }
}
