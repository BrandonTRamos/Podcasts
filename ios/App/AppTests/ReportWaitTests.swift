import XCTest

final class ReportWaitTests: XCTestCase {
    private let one = DownloadTask(attempt: "a", episode: "one")
    private let two = DownloadTask(attempt: "b", episode: "two")
    private let launch = ContinuousClock.now
    private var reports = ReportWait()

    private func after(_ seconds: Double) -> ContinuousClock.Instant { launch.advanced(by: .seconds(seconds)) }

    func testItWaitsAfterLaunchEvenWithNoneMissing() {
        XCTAssertFalse(reports.isSettled)
        XCTAssertTrue(reports.looked(missing: [], at: launch))
        XCTAssertFalse(reports.isSettled)
        // Looked at again meanwhile, as when JavaScript asks.
        XCTAssertFalse(reports.looked(missing: [], at: after(1)))

        let end = reports.timeIsUp(missing: [], at: after(5))
        XCTAssertEqual(end.cutOff, [])
        XCTAssertFalse(end.waitAgain)
        XCTAssertTrue(reports.isSettled)
        XCTAssertFalse(reports.looked(missing: [], at: after(60)))
        XCTAssertTrue(reports.isSettled)
    }

    func testOneIsCutOffIfItStillHasNoTaskAndHasNotBeenReportedOn() {
        XCTAssertTrue(reports.looked(missing: [one, two], at: launch))
        // The other has been reported on since.
        let end = reports.timeIsUp(missing: [one], at: after(5))
        XCTAssertEqual(end.cutOff, [one])
        XCTAssertFalse(end.waitAgain)
        XCTAssertTrue(reports.isSettled)
    }

    func testItWaitsAgainForOneMissingOnReturn() {
        _ = reports.looked(missing: [], at: launch)
        _ = reports.timeIsUp(missing: [], at: after(5))

        XCTAssertTrue(reports.looked(missing: [one], at: after(60)))
        XCTAssertFalse(reports.isSettled)
        XCTAssertEqual(reports.timeIsUp(missing: [one], at: after(65)).cutOff, [one])
        XCTAssertTrue(reports.isSettled)
    }

    func testTheTimeThatTheAppWasSuspendedDoesNotCount() {
        XCTAssertTrue(reports.looked(missing: [one], at: launch))
        let onReturn = reports.timeIsUp(missing: [one, two], at: after(3600))
        XCTAssertEqual(onReturn.cutOff, [])
        XCTAssertTrue(onReturn.waitAgain)
        XCTAssertFalse(reports.isSettled)

        let end = reports.timeIsUp(missing: [one, two], at: after(3605))
        XCTAssertEqual(end.cutOff, [one, two])
        XCTAssertFalse(end.waitAgain)
        XCTAssertTrue(reports.isSettled)
    }

    func testOneThatComesToBeMissingMeanwhileIsGivenItsTimeToo() {
        XCTAssertTrue(reports.looked(missing: [one], at: launch))
        XCTAssertFalse(reports.looked(missing: [one, two], at: after(4)))

        let end = reports.timeIsUp(missing: [one, two], at: after(5))
        XCTAssertEqual(end.cutOff, [one])
        XCTAssertTrue(end.waitAgain)
        XCTAssertFalse(reports.isSettled)
        XCTAssertEqual(reports.timeIsUp(missing: [two], at: after(10)).cutOff, [two])
        XCTAssertTrue(reports.isSettled)
    }
}
