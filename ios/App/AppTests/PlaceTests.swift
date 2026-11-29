import XCTest

final class PlaceTests: XCTestCase {
    func testIsWhereItWasLoadedUntilThePlayerPlaysOnFromThere() {
        var place = Place(at: 750.123456)
        // The player says zero until its file has loaded.
        XCTAssertEqual(place.position(player: 0), 750.123456)
        let move = place.move(to: 750.123456)
        XCTAssertTrue(place.arrived(move))
        // Where the player landed, which is close, but not to the digit.
        XCTAssertEqual(place.position(player: 750.1), 750.123456)
        place.played(to: 750.6)
        XCTAssertEqual(place.position(player: 750.8), 750.8)
    }

    func testStaysWhereItIsToMoveUntilTheLastMoveIsMade() {
        var place = Place(at: 0)
        place.played(to: 10)
        let first = place.move(to: 100)
        let second = place.move(to: 200)
        place.played(to: 10.5)
        XCTAssertEqual(place.position(player: 10.5), 200)
        XCTAssertFalse(place.arrived(first))
        XCTAssertTrue(place.isMoving)
        XCTAssertTrue(place.arrived(second))
        XCTAssertFalse(place.isMoving)
        place.played(to: 200.5)
        XCTAssertEqual(place.position(player: 201), 201)
    }

    func testStaysPutOncePaused() {
        var place = Place(at: 0)
        place.played(to: 99.75)
        place.stay(at: 100)
        XCTAssertEqual(place.position(player: 100.2), 100)
        place.stay(at: 100.2)
        XCTAssertEqual(place.position(player: 0), 100)
    }

    func testIsNotLostToAFileThatSaysItIsAtTheStartAsItFails() {
        var place = Place(at: 0)
        place.played(to: 600)
        place.stay(at: 0)
        XCTAssertEqual(place.position(player: 0), 600)
    }

    func testIsNotLostToAPlayerWithNoPosition() {
        var place = Place(at: 0)
        place.played(to: 600)
        XCTAssertEqual(place.position(player: .nan), 600)
        place.played(to: .nan)
        XCTAssertEqual(place.position(player: .infinity), 600)
    }

    func testKeepsTheLastPlaceSeenWhenTheFileIsTakenAway() {
        var place = Place(at: 0)
        place.played(to: 600)
        place.lostFile()
        XCTAssertEqual(place.position(player: 0), 600)
    }

    func testFollowsANewFileThoughTheOldOneWasTakenAwayDuringAMove() {
        var place = Place(at: 0)
        place.played(to: 600)
        let move = place.move(to: 0)
        place.lostFile()
        XCTAssertFalse(place.isMoving)
        // The old file's answer, coming late.
        XCTAssertFalse(place.arrived(move))
        XCTAssertEqual(place.position(player: 600), 0)
        place.played(to: 0.5)
        XCTAssertEqual(place.position(player: 0.75), 0.75)
    }

    private let noon = Date(timeIntervalSince1970: 1_794_657_600)
    private func after(_ seconds: Double) -> Date { noon.addingTimeInterval(seconds) }

    func testHasNoChangeToTakeUntilItMoves() {
        var place = Place(at: 750.123456)
        XCTAssertNil(place.takeChange())
        place.stay(at: 0)
        place.lostFile()
        XCTAssertNil(place.takeChange())
    }

    func testHasEachChangeOnceWithWhenItWasMade() {
        var place = Place(at: 0)
        place.played(to: 10, at: after(10))
        XCTAssertEqual(place.takeChange()?.seconds, 10)
        XCTAssertNil(place.takeChange())

        _ = place.move(to: 100, at: after(20))
        // Where the player still is, as it moves.
        place.played(to: 10.5, at: after(21))
        let moved = place.takeChange()
        XCTAssertEqual(moved?.seconds, 100)
        XCTAssertEqual(moved?.at, after(20))
        XCTAssertNil(place.takeChange())
    }

    func testDatesAPauseFromWhenItLastPlayedOn() {
        var place = Place(at: 0)
        place.played(to: 0, at: noon)
        place.played(to: 100, at: after(100))
        // Told only hours later, when the app is no longer suspended.
        place.played(to: 100, at: after(9000))
        place.stay(at: 100.25)
        let change = place.takeChange()
        XCTAssertEqual(change?.seconds, 100.25)
        XCTAssertEqual(change?.at, after(100))
    }

    func testKeepsItsTimeWhenItsFileIsLoadedAfresh() {
        var place = Place(at: 0)
        place.played(to: 100, at: after(100))
        place.lostFile()
        _ = place.move(to: 100, at: after(9000))
        XCTAssertEqual(place.takeChange()?.at, after(100))
    }

    func testDatesAPauseJustAfterItStartedFromTheStart() {
        var place = Place(at: 0)
        place.played(to: 0, at: noon)
        place.stay(at: 0.25)
        XCTAssertEqual(place.takeChange()?.at, noon)
    }

    func testDoesNotTakeAPlaceFromAFileThatSaysItIsAtTheStartAsItFails() {
        var place = Place(at: 0)
        place.played(to: 600, at: noon)
        XCTAssertEqual(place.takeChange()?.seconds, 600)
        place.stay(at: 0)
        place.lostFile()
        XCTAssertNil(place.takeChange())
    }

    // MARK: - What an end means

    func testAnEndThatItPlayedToIsOne() {
        var place = Place(at: 3590)
        place.played(to: 3590.02, at: noon)
        place.played(to: 3590.52, at: after(0.5))
        XCTAssertEqual(place.end(at: after(10), length: 3600), .here)
        // However the player's pause and its end are told of.
        place.stay(at: 3600)
        XCTAssertEqual(place.end(at: after(10), length: nil), .here)
    }

    func testAnEndWithNothingPlayedIsNotOne() {
        // Its file is shorter than the one that the place is from, so the player is put at its end.
        var place = Place(at: 1690)
        XCTAssertEqual(place.end(at: noon, length: 1671), .unplayed)
        place.played(to: 1671, at: noon)
        place.played(to: 1671.02, at: after(0.1))
        XCTAssertEqual(place.end(at: after(0.2), length: 1671), .unplayed)
        place.stay(at: 1671.02)
        XCTAssertEqual(place.end(at: after(0.2), length: nil), .unplayed)
    }

    func testAnEndWithNothingPlayedInAFileLoadedAfreshIsNotOne() {
        var place = Place(at: 0)
        place.played(to: 1, at: noon)
        place.played(to: 1690, at: after(1689))
        XCTAssertEqual(place.fit, .known)
        place.lostFile()
        XCTAssertEqual(place.end(at: after(1700), length: 1671), .unplayed)
    }

    func testAnEndIsOneIfItEndsAtOnceAgainAfterItWasBroughtBack() {
        var place = Place(at: 1690)
        let move = place.move(to: 1685, fit: .broughtBack, at: noon)
        XCTAssertTrue(place.arrived(move))
        XCTAssertEqual(place.end(at: after(1), length: nil), .here)

        // Put somewhere else since, it is asked of that place.
        let next = place.move(to: 1700, at: after(2))
        XCTAssertTrue(place.arrived(next))
        XCTAssertEqual(place.end(at: after(3), length: nil), .unplayed)
    }

    func testAnEndIsOneIfTheListenerMovedThere() {
        var place = Place(at: 0)
        let move = place.move(to: 3600, fit: .known, at: noon)
        // Told of before the move was.
        XCTAssertEqual(place.end(at: after(0.1), length: 3600), .here)
        XCTAssertTrue(place.arrived(move))
        XCTAssertEqual(place.end(at: after(0.1), length: 3600), .here)
    }

    func testAnEndIsStillOneIfItWasMovedFromThereBeforeItWasToldOf() {
        var place = Place(at: 0)
        place.played(to: 3599, at: noon)
        place.played(to: 3599.5, at: after(0.5))
        // At 0.75, it ended. Skipped back twice.
        _ = place.move(to: 3584.5, fit: .known, at: after(1))
        _ = place.move(to: 3569.5, fit: .known, at: after(2))
        XCTAssertEqual(place.end(at: after(0.75), length: 3600), .since(3599.5))
        XCTAssertEqual(place.position(player: 3600), 3569.5)
    }

    func testAnEndIsNotOneIfItHadAlreadyBeenMovedElsewhere() {
        var place = Place(at: 0)
        place.played(to: 3599, at: noon)
        place.played(to: 3599.5, at: after(0.5))
        _ = place.move(to: 600, fit: .known, at: after(1))
        // It played on to its end before the player moved.
        XCTAssertEqual(place.end(at: after(1.1), length: 3600), .elsewhere)
        XCTAssertEqual(place.end(at: after(1.1), length: nil), .elsewhere)
    }

    func testAnEndWithNothingPlayedIsNotOneThoughItWasMovedSince() {
        var place = Place(at: 1690)
        _ = place.move(to: 600, fit: .known, at: after(1))
        XCTAssertEqual(place.end(at: noon, length: 1671), .elsewhere)
    }

    // MARK: - Whether to play on after an end

    func testPlaysOnAfterAnEndWhileItWasWanted() {
        XCTAssertTrue(Place.End.isToPlayOn(isWanted: true, pausedItself: nil, endedAt: noon))
    }

    func testPlaysOnThoughThePlayerSaidThatItPausedAsItEnded() {
        for seconds in [-0.5, 0, 0.5] {
            XCTAssertTrue(Place.End.isToPlayOn(isWanted: false, pausedItself: after(seconds), endedAt: noon))
        }
    }

    func testStaysPausedAfterAnyOtherPause() {
        // The listener, an interruption or a lost output.
        XCTAssertFalse(Place.End.isToPlayOn(isWanted: false, pausedItself: nil, endedAt: noon))
        XCTAssertFalse(Place.End.isToPlayOn(isWanted: false, pausedItself: after(-5), endedAt: noon))
    }

    // MARK: - Places and lengths

    func testAMoveStopsAtTheStartAndAtTheEndIfItIsKnown() {
        XCTAssertEqual(Place.within(-5, length: 2712), 0)
        XCTAssertEqual(Place.within(1800, length: 2712), 1800)
        XCTAssertEqual(Place.within(2730, length: 2712), 2712)
        XCTAssertEqual(Place.within(2730, length: nil), 2730)
    }

    func testThePlaceIsKeptAsItIsUnlessItIsAtOrPastTheFilesEnd() {
        XCTAssertEqual(Place.fitting(1500, length: 1671), 1500)
        XCTAssertEqual(Place.fitting(1670.9, length: 1671), 1670.9)
        // It was in the last seconds of a file that is 28 s longer.
        XCTAssertEqual(Place.fitting(1690, length: 1671), 1666)
        XCTAssertEqual(Place.fitting(1671, length: 1671), 1666)
        XCTAssertEqual(Place.fitting(10, length: 3), 0)
    }

    func testThePlaceIsKeptIfTheLengthIsNotKnown() {
        XCTAssertEqual(Place.fitting(1690, length: .nan), 1690)
        XCTAssertEqual(Place.fitting(1690, length: .infinity), 1690)
        XCTAssertEqual(Place.fitting(1690, length: 0), 1690)
    }

    func testAPlaceWhereTheFileEndedAtOnceIsBroughtBackWhateverItsLength() {
        // Its length wasn't known, or was a guess that was too long.
        XCTAssertEqual(Place.broughtBack(1690, length: .nan), 1685)
        XCTAssertEqual(Place.broughtBack(1690, length: 3400), 1685)
        XCTAssertEqual(Place.broughtBack(1690, length: 1671), 1666)
        XCTAssertEqual(Place.broughtBack(2, length: 1671), 0)
    }
}
