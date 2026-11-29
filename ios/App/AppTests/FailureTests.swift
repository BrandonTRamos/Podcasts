import XCTest

final class FailureTests: XCTestCase {
    private func failure(_ domain: String, _ code: Int, behind: NSError? = nil) -> NSError {
        NSError(domain: domain, code: code, userInfo: behind.map { [NSUnderlyingErrorKey: $0] } ?? [:])
    }

    func testTellsANetworkFailureFromAFileThatCannotBePlayed() {
        XCTAssertTrue(Failure(URLError(.notConnectedToInternet)).isNetwork)
        XCTAssertTrue(Failure(URLError(.networkConnectionLost)).isNetwork)
        XCTAssertFalse(Failure(URLError(.fileDoesNotExist)).isNetwork)
        // What iOS says of a plain http address.
        XCTAssertFalse(Failure(URLError(.appTransportSecurityRequiresSecureConnection)).isNetwork)
        XCTAssertFalse(Failure(failure("AVFoundationErrorDomain", NSURLErrorTimedOut)).isNetwork)
        XCTAssertFalse(Failure(nil).isNetwork)
    }

    func testFindsANetworkFailureBehindAnother() {
        let behind = failure(NSURLErrorDomain, NSURLErrorTimedOut)
        let error = Failure(failure("AVFoundationErrorDomain", -11800, behind: behind))
        XCTAssertTrue(error.isNetwork)
        XCTAssertEqual(error.summary, "AVFoundationErrorDomain -11800 < NSURLErrorDomain -1001")
    }

    func testKnowsThatThePhoneIsFull() {
        XCTAssertTrue(Failure(CocoaError(.fileWriteOutOfSpace)).isOutOfSpace)
        let full = failure(NSPOSIXErrorDomain, 28)
        XCTAssertTrue(Failure(failure(NSURLErrorDomain, NSURLErrorCannotWriteToFile, behind: full)).isOutOfSpace)
        XCTAssertFalse(Failure(URLError(.cannotWriteToFile)).isOutOfSpace)
        XCTAssertFalse(Failure(failure(NSURLErrorDomain, 28)).isOutOfSpace)
    }

    func testTellsThatIOSRestartedWhatPlaysAudio() {
        let restart = failure("AVFoundationErrorDomain", -11819)
        XCTAssertTrue(Failure(restart).isRestart)
        XCTAssertTrue(Failure(failure("AVFoundationErrorDomain", -11800, behind: restart)).isRestart)
        XCTAssertFalse(Failure(failure("AVFoundationErrorDomain", -11800)).isRestart)
        XCTAssertFalse(Failure(failure(NSURLErrorDomain, -11819)).isRestart)
        XCTAssertFalse(Failure(nil).isRestart)
    }

    func testNeverHoldsAnAddress() {
        let address = "https://media.example.com/episode.mp3?key=secret"
        let error = URLError(.badServerResponse, userInfo: [
            NSURLErrorFailingURLErrorKey: URL(string: address) as Any,
            NSLocalizedDescriptionKey: "No answer from \(address)"
        ])
        XCTAssertEqual(Failure(error).summary, "NSURLErrorDomain -1011")
        // Anything can be a domain, and any of these can be behind another.
        let own = failure(address, -1, behind: failure("media.example.com", -2, behind: error as NSError))
        XCTAssertEqual(Failure(own).summary, "other -1 < other -2 < NSURLErrorDomain -1011")
    }

    func testCopesWithNoReason() {
        XCTAssertEqual(Failure(nil).summary, "no reason given")
    }
}
