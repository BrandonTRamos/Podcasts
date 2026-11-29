import XCTest

final class RecoveryTests: XCTestCase {
    private func gotGoing() -> Recovery {
        var recovery = Recovery()
        recovery.becameReady()
        return recovery
    }

    /// Plays on for this long, looked at twice a second.
    private func play(_ recovery: inout Recovery, from start: Double = 100, for seconds: Double) {
        for half in 0...Int(seconds * 2) { recovery.played(to: start + Double(half) / 2) }
    }

    func testGivesUpAtOnceOnAFileThatNeverGotGoing() {
        var recovery = Recovery()
        XCTAssertEqual(recovery.failed(wanted: true, network: false), .giveUp)
        XCTAssertEqual(recovery.failed(wanted: true, network: true), .giveUp)
    }

    func testLoadsAFileThatFailsWhilePausedAfreshWhenItIsPlayed() {
        var neverPlayed = Recovery()
        XCTAssertEqual(neverPlayed.failed(wanted: false, network: true), .whenPlayed)
        var recovery = gotGoing()
        XCTAssertEqual(recovery.failed(wanted: false, network: false), .whenPlayed)
        // That was not one of its tries.
        XCTAssertEqual(recovery.failed(wanted: true, network: false), .tryAgain(after: 1))
    }

    func testTriesAFileThatHadGotGoingThreeTimesThenGivesUp() {
        var recovery = gotGoing()
        XCTAssertEqual(recovery.failed(wanted: true, network: false), .tryAgain(after: 1))
        XCTAssertEqual(recovery.failed(wanted: true, network: false), .tryAgain(after: 4))
        XCTAssertEqual(recovery.failed(wanted: true, network: false), .tryAgain(after: 10))
        XCTAssertEqual(recovery.failed(wanted: true, network: false), .giveUp)
    }

    func testKeepsTryingForAsLongAsTheNetworkIsAtFault() {
        var recovery = gotGoing()
        for wait in [1, 4, 10, 30, 30, 30] as [TimeInterval] {
            XCTAssertEqual(recovery.failed(wanted: true, network: true), .tryAgain(after: wait))
        }
    }

    func testKeepsTryingOneThatItMovedOnToWhileTheNetworkIsAtFaultThoughItNeverGotGoing() {
        var recovery = Recovery()
        recovery.isMovedOnTo = true
        for wait in [1, 4, 10, 30, 30] as [TimeInterval] {
            XCTAssertEqual(recovery.failed(wanted: true, network: true), .tryAgain(after: wait))
        }
        XCTAssertEqual(recovery.failed(wanted: true, network: false), .giveUp)
    }

    func testStartsItsTriesAgainOnceTheFileHasSettled() {
        var recovery = gotGoing()
        _ = recovery.failed(wanted: true, network: false)
        play(&recovery, for: 9)
        XCTAssertEqual(recovery.failed(wanted: true, network: false), .tryAgain(after: 4))
        play(&recovery, for: 10)
        XCTAssertEqual(recovery.failed(wanted: true, network: false), .tryAgain(after: 1))
    }

    func testDoesNotTakeASeekForPlayback() {
        var recovery = gotGoing()
        _ = recovery.failed(wanted: true, network: false)
        recovery.played(to: 100)
        recovery.played(to: 2000)
        recovery.played(to: 100)
        XCTAssertEqual(recovery.failed(wanted: true, network: false), .tryAgain(after: 4))
    }

    func testLeavesAFileThatNeverGotGoingToLoad() {
        XCTAssertNil(Recovery().stuckWait)
    }

    func testGivesAFileThatStopsLongerEachTimeUntilItHasSettled() {
        var recovery = gotGoing()
        var waits: [TimeInterval?] = []
        for _ in 0..<4 {
            waits.append(recovery.stuckWait)
            recovery.wasStuck()
        }
        XCTAssertEqual(waits, [20, 40, 60, 60])
        play(&recovery, for: 10)
        XCTAssertEqual(recovery.stuckWait, 20)
    }
}
