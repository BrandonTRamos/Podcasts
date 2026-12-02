import XCTest

final class EmbeddedChaptersTests: XCTestCase {
    private func reported(_ found: [(Double, String?)]) -> [EmbeddedChapter] {
        EmbeddedChapters.reported(found.map { FoundChapter(start: $0.0, title: $0.1) })
    }

    private func chapter(_ start: Double, _ title: String) -> EmbeddedChapter {
        EmbeddedChapter(start: start, title: title)
    }

    func testReportsEachChapterAsTheFileGaveIt() {
        XCTAssertEqual(
            reported([(0, "Hello"), (61.5, "The middle"), (1800, "Goodbye")]),
            [chapter(0, "Hello"), chapter(61.5, "The middle"), chapter(1800, "Goodbye")]
        )
    }

    func testPutsThemInOrderOfTheirStarts() {
        XCTAssertEqual(
            reported([(300, "Second"), (0, "First"), (900, "Third")]),
            [chapter(0, "First"), chapter(300, "Second"), chapter(900, "Third")]
        )
    }

    func testKeepsTheFirstOfTwoThatStartTogether() {
        XCTAssertEqual(
            reported([(0, "Hello"), (300, "One"), (300, "Two"), (900, "Bye")]),
            [chapter(0, "Hello"), chapter(300, "One"), chapter(900, "Bye")]
        )
    }

    func testLeavesOutStartsThatAreNotSecondsFromTheStart() {
        XCTAssertEqual(
            reported([(-1, "Before"), (.nan, "Nowhere"), (.infinity, "Never"), (0, "Hello"), (60, "Bye")]),
            [chapter(0, "Hello"), chapter(60, "Bye")]
        )
    }

    func testTrimsTitlesAndCutsThemTo200Characters() {
        let long = String(repeating: "é", count: 250)
        let titles = reported([(0, "  Hello \n"), (60, long)]).map(\.title)
        XCTAssertEqual(titles, ["Hello", String(repeating: "é", count: 200)])
    }

    func testNamesAChapterWithNoTitleByItsPlace() {
        XCTAssertEqual(
            reported([(0, nil), (60, "   "), (120, "Bye")]).map(\.title),
            ["Chapter 1", "Chapter 2", "Bye"]
        )
    }

    func testReportsAtMost100() {
        let found = (0..<150).map { (Double(149 - $0) * 10, Optional("Chapter at \(149 - $0)")) }
        let chapters = reported(found)
        XCTAssertEqual(chapters.count, 100)
        XCTAssertEqual(chapters.first, chapter(0, "Chapter at 0"))
        XCTAssertEqual(chapters.last, chapter(990, "Chapter at 99"))
    }

    func testReportsNoneForFewerThanTwo() {
        XCTAssertEqual(reported([]), [])
        XCTAssertEqual(reported([(0, "Only")]), [])
        XCTAssertEqual(reported([(0, "Only"), (0, "Same start"), (-5, "Before")]), [])
    }

    func testGivesJavaScriptTheStartAndTitle() {
        let given = chapter(61.5, "The middle").forJavaScript
        XCTAssertEqual(given["start"] as? Double, 61.5)
        XCTAssertEqual(given["title"] as? String, "The middle")
        XCTAssertEqual(given.count, 2)
    }
}
