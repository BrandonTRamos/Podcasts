import XCTest

final class NowPlayingTests: XCTestCase {
    private func shown(
        at position: Double, fileDuration: Double? = nil, feedDuration: Double? = nil, rate: Double = 1
    ) -> NowPlaying {
        NowPlaying(
            title: "An episode", podcast: "A show", position: position, fileDuration: fileDuration,
            feedDuration: feedDuration, speed: 1, rate: rate
        )
    }

    func testHasTheFilesLengthOnceKnownAndTheFeedsUntilThen() {
        XCTAssertEqual(shown(at: 0, fileDuration: 2712, feedDuration: 2700).duration, 2712)
        XCTAssertEqual(shown(at: 0, feedDuration: 2700).duration, 2700)
        XCTAssertNil(shown(at: 0).duration)
    }

    func testHasNoLengthThatIsNotOne() {
        XCTAssertEqual(shown(at: 0, fileDuration: .nan, feedDuration: 2700).duration, 2700)
        XCTAssertNil(shown(at: 0, fileDuration: .infinity, feedDuration: 0).duration)
    }

    func testIsNeverPastTheEndOrBeforeTheStart() {
        XCTAssertEqual(shown(at: 2750, feedDuration: 2700).position, 2700)
        XCTAssertEqual(shown(at: -3).position, 0)
        XCTAssertEqual(shown(at: 2750).position, 2750)
    }

    func testIsLeftToMoveOnByItselfWhileIOSIsRight() {
        XCTAssertFalse(shown(at: 100).isOff(from: shown(at: 160.5), after: 60))
        XCTAssertFalse(shown(at: 100, rate: 3).isOff(from: shown(at: 280), after: 60))
        XCTAssertFalse(shown(at: 100, rate: 0).isOff(from: shown(at: 100), after: 60))
    }

    func testIsOffOnceItIsFarFromWhereIOSHasMovedItTo() {
        XCTAssertTrue(shown(at: 100).isOff(from: shown(at: 157), after: 60))
        XCTAssertTrue(shown(at: 100).isOff(from: shown(at: 163), after: 60))
        XCTAssertTrue(shown(at: 100, rate: 0).isOff(from: shown(at: 102), after: 60))
    }

    func testIsNotOffForPlayingPastTheEndThatTheFeedGives() {
        let end = shown(at: 2700, feedDuration: 2700)
        XCTAssertFalse(end.isOff(from: shown(at: 2760, feedDuration: 2700), after: 60))
    }

    func testAMoveStopsAtTheStartAndAtTheEndIfItIsKnown() {
        XCTAssertEqual(NowPlaying.within(-5, length: 2712), 0)
        XCTAssertEqual(NowPlaying.within(1800, length: 2712), 1800)
        XCTAssertEqual(NowPlaying.within(2730, length: 2712), 2712)
        XCTAssertEqual(NowPlaying.within(2730, length: nil), 2730)
    }
}
