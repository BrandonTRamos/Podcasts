import XCTest

final class RunHistoryTests: XCTestCase {
    private let folder = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
    private var file: URL { folder.appending(path: "runs.json") }
    private let start = Date(timeIntervalSince1970: 1_795_939_200)

    override func setUpWithError() throws {
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    }

    override func tearDownWithError() throws {
        try FileManager.default.removeItem(at: folder)
    }

    private func run(_ id: String, build: String = "6.1", process: Int32 = 100, after seconds: Double = 0) -> Run {
        Run(id: id, build: build, process: process, started: start + seconds)
    }

    /// Launches the app: a run that has read the ones before it.
    private func launch(_ run: Run) -> RunHistory {
        let runs = RunHistory(in: file, current: run)
        XCTAssertTrue(runs.readEarlier())
        XCTAssertFalse(runs.readEarlier())
        runs.update(at: run.started) { _ in }
        return runs
    }

    private func lastLine(_ runs: RunHistory) -> String? {
        runs.earlier?.last.map { "\($0.howItEnded.what)\($0.howItEnded.details.text)" }
    }

    func testSaysThatTheCauseIsUnknownWhenTheRunEndedWithoutAWord() {
        XCTAssertEqual(launch(run("first")).earlier, [])
        let first = launch(run("first"))
        first.update(at: start + 5) {
            $0.episode = "episode-1"
            $0.position = 605
            $0.doing = .playing
            $0.isInBackground = true
        }
        let second = launch(run("second", after: 60))
        XCTAssertEqual(second.earlier?.last?.episode, "episode-1")
        XCTAssertEqual(
            lastLine(second),
            "last run ended without a word, cause unknown run=first build=6.1 seen=11-29T08:00:05.000"
                + " app=background was=playing t=605.0"
        )
    }

    func testDoesNotTakeBeingToldOfTheEndForItsCause() {
        launch(run("first")).update(at: start + 5) { $0.toldOfEnd = self.start + 5 }
        XCTAssertEqual(
            lastLine(launch(run("second", after: 60))),
            "last run was told by iOS that it was ending, but not why run=first build=6.1"
                + " seen=11-29T08:00:05.000 app=foreground was=paused"
        )
    }

    func testSaysThatTheRunWasClosedOnlyIfIOSSaidSoAsItEnded() {
        let first = launch(run("first"))
        first.update(at: start) { $0.scene = "scene-1" }
        XCTAssertEqual(first.closed(scene: "scene-1", at: start + 5), .thisRun)
        // iOS may then also say that it is ending.
        first.update(at: start + 6) { $0.toldOfEnd = self.start + 6 }
        let second = launch(run("second", after: 60))
        XCTAssertTrue(lastLine(second)!.hasPrefix("last run was closed from the app switcher, iOS said run=first"))

        // One that carries on after it was closed ended some other way.
        second.update(at: start + 60) { $0.scene = "scene-2" }
        XCTAssertEqual(second.closed(scene: "scene-2", at: start + 65), .thisRun)
        second.update(at: start + 95) { $0.position = 700 }
        XCTAssertTrue(lastLine(launch(run("third", after: 200)))!.hasPrefix("last run ended without a word, cause unknown"))
    }

    func testKnowsWhichRunWasClosedWhenToldAtALaterLaunchButNotWhetherThatEndedIt() {
        launch(run("first")).update(at: start) { $0.scene = "scene-1" }
        // The same one is used again until it is closed.
        launch(run("second", after: 60)).update(at: start + 60) { $0.scene = "scene-1" }
        let third = launch(run("third", after: 120))

        guard case .earlierRun(let closed) = third.closed(scene: "scene-1", at: start + 120) else {
            return XCTFail("It should have been an earlier run")
        }
        XCTAssertEqual(closed.id, "second")
        XCTAssertEqual(third.closed(scene: "scene-9", at: start + 120), .unknown)
        XCTAssertNil(third.current.closed)
        XCTAssertTrue(lastLine(third)!.contains("cause unknown"))
    }

    func testFindsTheRunThatAReportIsAboutOnlyIfItCanBeNoOther() {
        _ = launch(run("first", process: 7))
        _ = launch(run("second", process: 8, after: 100))
        _ = launch(run("third", build: "6.2", process: 7, after: 200))
        // iOS uses a process number again.
        _ = launch(run("fourth", process: 7, after: 300))
        let runs = launch(run("now", process: 7, after: 400))
        func find(_ process: Int32?, _ build: String, _ from: Double, _ to: Double) -> String? {
            runs.earlierRun(process: process, build: build, during: DateInterval(start: start + from, end: start + to))?.id
        }
        XCTAssertEqual(find(7, "6.1", 50, 50), "first")
        XCTAssertEqual(find(8, "6.1", 0, 1_000), "second")
        XCTAssertEqual(find(7, "6.2", 250, 250), "third")
        XCTAssertNil(find(7, "6.1", 0, 1_000), "It could be the first or the fourth")
        XCTAssertNil(find(8, "6.1", 250, 250), "It had ended by then")
        XCTAssertNil(find(7, "6.1", 450, 450), "It can't be this run")
        XCTAssertNil(find(nil, "6.1", 50, 50))
    }

    func testKeepsOnlyTheLatestRuns() {
        for number in 0..<30 { _ = launch(run("\(number)", after: Double(number))) }
        XCTAssertEqual(launch(run("now", after: 100)).earlier?.map(\.id), (20..<30).map(String.init))
    }

    func testNeverReplacesAFileThatItCannotReadAndReadsItOnceItCan() throws {
        _ = launch(run("first"))
        try FileManager.default.setAttributes([.posixPermissions: 0o000], ofItemAtPath: file.path)
        let second = RunHistory(in: file, current: run("second", after: 60))
        XCTAssertFalse(second.readEarlier())
        second.update(at: start + 60) { $0.episode = "episode-1" }
        XCTAssertNil(second.earlier)

        try FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: file.path)
        XCTAssertTrue(second.readEarlier())
        XCTAssertEqual(second.earlier?.map(\.id), ["first"])
        second.update(at: start + 61) { _ in }
        XCTAssertEqual(launch(run("third", after: 120)).earlier?.map(\.id), ["first", "second"])
    }

    func testStartsAgainIfTheFileMakesNoSense() throws {
        try Data("not JSON".utf8).write(to: file)
        XCTAssertEqual(launch(run("first")).earlier, [])
    }
}
