import XCTest

final class DownloadAnswerTests: XCTestCase {
    private func verdict(
        _ status: Int = 200, type: String? = "audio/mpeg", from address: String = "https://cdn.example.com/a.mp3",
        total: Int64? = 1000, size: Int64 = 1000
    ) -> DownloadAnswer.Verdict {
        DownloadAnswer(status: status, type: type, address: URL(string: address), total: total).verdict(size: size)
    }

    func testAWholeFileIsTaken() {
        XCTAssertEqual(verdict(), .whole(ending: "mp3"))
        // The answer to a resumed download is to its last request, which was for part of the file.
        XCTAssertEqual(verdict(206), .whole(ending: "mp3"))
        XCTAssertEqual(verdict(total: nil), .whole(ending: "mp3"))
    }

    func testAnAnswerThatIsNotTheFileIsRefusedThoughIOSStoredIt() {
        XCTAssertEqual(verdict(404), .notTheFile)
        XCTAssertEqual(verdict(403, total: nil), .notTheFile)
        XCTAssertEqual(verdict(503, total: nil), .notTheFile)
        XCTAssertEqual(verdict(type: "text/html"), .notTheFile)
        XCTAssertEqual(verdict(type: "Application/JSON"), .notTheFile)
        XCTAssertEqual(verdict(total: 0, size: 0), .notTheFile)
        XCTAssertEqual(verdict(total: nil, size: 0), .notTheFile)
    }

    func testAFileOfTheWrongSizeIsNeverTaken() {
        XCTAssertEqual(verdict(size: 999), .startAgain)
        XCTAssertEqual(verdict(206, size: 999), .startAgain)
        XCTAssertEqual(verdict(size: 1001), .tooLong)
    }

    func testThereBeingNothingToGoOnFromStartsItAgain() {
        XCTAssertEqual(verdict(416, type: "text/html", total: nil, size: 20), .startAgain)
    }

    func testItsNameEndsInWhatItHoldsWhateverItsAddressSays() {
        XCTAssertEqual(verdict(type: "audio/x-m4a"), .whole(ending: "m4a"))
        XCTAssertEqual(verdict(type: "audio/mpeg", from: "https://cdn.example.com/get?id=1"), .whole(ending: "mp3"))
    }

    func testItsNameEndsAsItsAddressDoesIfItsTypeSaysNothing() {
        XCTAssertEqual(
            verdict(type: "application/octet-stream", from: "https://cdn.example.com/a.m4a?key=b"), .whole(ending: "m4a")
        )
        XCTAssertEqual(verdict(type: nil, from: "https://cdn.example.com/a.m4a"), .whole(ending: "m4a"))
    }

    func testItsNameEndsInMp3IfNothingSaysWhatItHolds() {
        for address in ["https://cdn.example.com/a", "https://cdn.example.com/a.php", "https://cdn.example.com/a.%2F.."] {
            XCTAssertEqual(verdict(type: "binary/octet-stream", from: address), .whole(ending: "mp3"), address)
        }
    }

    func testItsLengthIsThatOfTheWholeFile() {
        func total(_ status: Int, range: String? = nil, length: String? = nil, encoding: String? = nil) -> Int64? {
            DownloadAnswer.total(status: status, range: range, length: length, encoding: encoding)
        }
        XCTAssertEqual(total(200, length: "1000"), 1000)
        XCTAssertEqual(total(200, length: "1000", encoding: "identity"), 1000)
        // That is how long the rest of it is.
        XCTAssertEqual(total(206, range: "bytes 400-999/1000", length: "600"), 1000)
        XCTAssertNil(total(206, range: "bytes 400-999/*", length: "600"))
        XCTAssertNil(total(206, length: "600"))
        XCTAssertNil(total(200, length: "300", encoding: "gzip"))
        XCTAssertNil(total(200))
        XCTAssertNil(total(200, length: "many"))
    }
}
