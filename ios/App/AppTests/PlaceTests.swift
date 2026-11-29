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
}
