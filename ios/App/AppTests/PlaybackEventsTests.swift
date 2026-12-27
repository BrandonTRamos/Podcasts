import XCTest

final class PlaybackEventsTests: XCTestCase {
    private let start = Date(timeIntervalSince1970: 1_000)
    private var events = PlaybackEvents()

    private func changed(
        to status: PlaybackStatus, outOfAudio: Bool = false, after seconds: Double = 0
    ) -> PlaybackEvents.Event? {
        events.changed(to: status, isOutOfAudio: outOfAudio, at: start + seconds)
    }

    func testAPauseFromBeforeTheLatestPlayIsNotAnInterruption() {
        XCTAssertFalse(PlaybackEvents.pausedItself(isPaused: true, rate: 1.15, toldToPlay: true))
        XCTAssertFalse(PlaybackEvents.pausedItself(isPaused: true, rate: 0, toldToPlay: false))
        XCTAssertFalse(PlaybackEvents.pausedItself(isPaused: false, rate: 0, toldToPlay: true))
        XCTAssertTrue(PlaybackEvents.pausedItself(isPaused: true, rate: 0, toldToPlay: true))
    }

    func testStartsOnceItPlaysAndNotWhileItWaits() {
        XCTAssertNil(changed(to: .waiting, outOfAudio: true))
        XCTAssertEqual(changed(to: .playing), .started)
        XCTAssertNil(changed(to: .playing))
        XCTAssertEqual(changed(to: .paused), .paused)
        XCTAssertNil(changed(to: .paused))
        XCTAssertEqual(changed(to: .playing), .started)
    }

    func testPausesThoughItNeverPlayed() {
        XCTAssertNil(changed(to: .waiting))
        XCTAssertEqual(changed(to: .paused), .paused)
    }

    func testIsOneStallHoweverManyTimesItIsTold() {
        _ = changed(to: .playing)
        XCTAssertEqual(events.stalled(at: start + 1), .stalled)
        XCTAssertNil(changed(to: .waiting, outOfAudio: true, after: 1.1))
        XCTAssertNil(events.stalled(at: start + 2))
        XCTAssertEqual(changed(to: .playing, after: 5), .recovered(after: 4, retries: 0))

        XCTAssertNil(changed(to: .waiting, after: 10))
        // The reason can come after the status.
        XCTAssertEqual(changed(to: .waiting, outOfAudio: true, after: 10.5), .stalled)
        XCTAssertNil(events.stalled(at: start + 11))
        XCTAssertEqual(changed(to: .playing, after: 12.5), .recovered(after: 2, retries: 0))
    }

    func testHasRecoveredIfItPlaysOnThoughItsStatusNeverChanged() {
        _ = changed(to: .playing)
        XCTAssertNil(events.played(to: 100, at: start))
        XCTAssertEqual(events.stalled(at: start + 1), .stalled)
        XCTAssertNil(changed(to: .playing, after: 1))
        XCTAssertNil(events.played(to: 100.5, at: start + 2))
        XCTAssertNil(events.played(to: 100.5, at: start + 2.5))
        XCTAssertEqual(events.played(to: 101, at: start + 3), .recovered(after: 2, retries: 0))
        XCTAssertNil(events.played(to: 101.5, at: start + 3.5))
    }

    func testDoesNotTakeWaitingAfterAMoveForAStall() {
        _ = changed(to: .playing)
        events.moved()
        XCTAssertNil(changed(to: .waiting, outOfAudio: true))
        XCTAssertNil(events.stalled(at: start))
        XCTAssertNil(changed(to: .playing))
        // Once it has played on from there, the next is one.
        XCTAssertNil(events.played(to: 500, at: start))
        XCTAssertNil(events.played(to: 500.5, at: start))
        XCTAssertEqual(changed(to: .waiting, outOfAudio: true), .stalled)
    }

    func testDoesNotTakeAMoveDuringAStallForARecovery() {
        _ = changed(to: .playing)
        XCTAssertEqual(changed(to: .waiting, outOfAudio: true), .stalled)
        events.moved()
        XCTAssertNil(changed(to: .waiting, outOfAudio: true))
        XCTAssertEqual(changed(to: .playing), .started)
    }

    func testDoesNotTakePausingDuringAStallForARecovery() {
        _ = changed(to: .playing)
        _ = changed(to: .waiting, outOfAudio: true)
        XCTAssertEqual(changed(to: .paused), .paused)
        XCTAssertEqual(changed(to: .playing), .started)
    }

    func testRecoversFromAFailureAndSaysHowManyTriesItTook() {
        _ = changed(to: .playing)
        XCTAssertTrue(events.failed(isTryingAgain: true, at: start + 10))
        XCTAssertNil(changed(to: .waiting, after: 10))
        XCTAssertTrue(events.retried(at: start + 11))
        XCTAssertTrue(events.failed(isTryingAgain: true, at: start + 12))
        XCTAssertTrue(events.retried(at: start + 16))
        XCTAssertEqual(changed(to: .playing, after: 17), .recovered(after: 7, retries: 2))
        XCTAssertTrue(events.retried(at: start + 60))
        XCTAssertEqual(changed(to: .waiting, after: 60), nil)
        XCTAssertEqual(changed(to: .playing, after: 61), .recovered(after: 1, retries: 1))
    }

    func testStopsWritingEachTryWhenThereAreManyButAlwaysThatItGaveUp() {
        _ = changed(to: .playing)
        var written = 0
        for number in 0..<100 {
            if events.failed(isTryingAgain: true, at: start + Double(number)) { written += 1 }
            if events.retried(at: start + Double(number)) { written += 1 }
        }
        XCTAssertEqual(written, 10)
        XCTAssertTrue(events.failed(isTryingAgain: false, at: start + 100))
    }

    func testSaysNothingMoreOfWhatFailedForGoodOrWasStopped() {
        _ = changed(to: .playing)
        XCTAssertTrue(events.failed(isTryingAgain: false, at: start))
        XCTAssertNil(changed(to: .failed))
        XCTAssertNil(changed(to: .waiting))
        XCTAssertEqual(changed(to: .playing), .started)
        events.stopped()
        XCTAssertNil(changed(to: .paused))
    }
}
