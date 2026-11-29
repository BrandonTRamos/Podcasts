import XCTest

final class EpisodeSourceTests: XCTestCase {
    private let stream = URL(string: "https://media.example.com/ep1.mp3")!
    private let copy = URL(filePath: "/Downloads/one.mp3")

    func testTheCopyIsPlayedIfThereIsOneAndTheStreamOtherwise() {
        var source = EpisodeSource(stream: stream)
        XCTAssertEqual(source.choose(copy: nil), stream)
        XCTAssertFalse(source.isCopy)
        XCTAssertEqual(source.choose(copy: copy), copy)
        XCTAssertTrue(source.isCopy)
        // It has been removed.
        XCTAssertEqual(source.choose(copy: nil), stream)
    }

    func testACopyThatArrivesTakesThePlaceOfTheStreamOnce() {
        var source = EpisodeSource(stream: stream)
        _ = source.choose(copy: nil)
        XCTAssertFalse(source.shouldChange(to: nil))
        XCTAssertTrue(source.shouldChange(to: copy))
        _ = source.choose(copy: copy)
        XCTAssertFalse(source.shouldChange(to: copy))
        // A file that has been opened still plays once it has been deleted.
        XCTAssertFalse(source.shouldChange(to: nil))
    }

    func testACopyPlaysThoughTheStreamHasNoValidAddress() {
        var source = EpisodeSource(stream: nil)
        XCTAssertEqual(source.choose(copy: copy), copy)
        XCTAssertNil(source.choose(copy: nil))
    }

    func testACopyThatCannotBePlayedIsNotTriedAgain() {
        var source = EpisodeSource(stream: stream)
        _ = source.choose(copy: copy)
        XCTAssertTrue(source.neverBecameReady())
        XCTAssertFalse(source.shouldChange(to: copy))
        XCTAssertEqual(source.choose(copy: copy), stream)
        XCTAssertFalse(source.shouldChange(to: copy))
        // Nothing else is left to try.
        XCTAssertFalse(source.neverBecameReady())
        let another = URL(filePath: "/Downloads/two.mp3")
        XCTAssertTrue(source.shouldChange(to: another))
    }

    func testThePlaceIsKeptAsItIsUnlessItIsAtOrPastTheFilesEnd() {
        XCTAssertEqual(EpisodeSource.place(1500, length: 1671), 1500)
        XCTAssertEqual(EpisodeSource.place(1670.9, length: 1671), 1670.9)
        // It was in the last seconds of a file that is 28 s longer.
        XCTAssertEqual(EpisodeSource.place(1690, length: 1671), 1666)
        XCTAssertEqual(EpisodeSource.place(1671, length: 1671), 1666)
        XCTAssertEqual(EpisodeSource.place(10, length: 3), 0)
    }

    func testThePlaceIsKeptIfTheLengthIsNotKnown() {
        XCTAssertEqual(EpisodeSource.place(1690, length: .nan), 1690)
        XCTAssertEqual(EpisodeSource.place(1690, length: .infinity), 1690)
        XCTAssertEqual(EpisodeSource.place(1690, length: 0), 1690)
    }

    func testAPlaceWhereTheFileEndedAtOnceIsBroughtBackWhateverItsLength() {
        // Its length wasn't known, or was a guess that was too long.
        XCTAssertEqual(EpisodeSource.broughtBack(1690, length: .nan), 1685)
        XCTAssertEqual(EpisodeSource.broughtBack(1690, length: 3400), 1685)
        XCTAssertEqual(EpisodeSource.broughtBack(1690, length: 1671), 1666)
        XCTAssertEqual(EpisodeSource.broughtBack(2, length: 1671), 0)
    }
}
