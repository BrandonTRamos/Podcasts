import XCTest

final class DownloadStoreTests: XCTestCase {
    private let folder = URL.temporaryDirectory.appending(path: "downloads-\(UUID().uuidString)")
    private let artwork = URL(string: "https://cdn.example.com/artwork.jpg")!
    private let cancelled = Failure(URLError(.cancelled))
    private let lostConnection = Failure(URLError(.networkConnectionLost))
    private var protected: [String] = []
    private var findings: [DownloadStore.Finding] = []
    private var store: DownloadStore!

    private var records: URL { folder.appending(path: "downloads.json") }

    override func setUp() {
        launch()
    }

    override func tearDown() {
        try? allow(0o700, at: folder)
        try? FileManager.default.removeItem(at: folder)
    }

    /// The app is launched, with what is in the folder, and checks it.
    private func launch() {
        store = DownloadStore(in: folder) { [weak self] in self?.protected.append($0.lastPathComponent) }
        findings = (try? store.check()) ?? []
    }

    private func allow(_ permissions: Int, at url: URL) throws {
        try FileManager.default.setAttributes([.posixPermissions: permissions], ofItemAtPath: url.path)
    }

    /// Puts something in the folder, as bytes of this length, if it isn't given.
    private func put(_ name: String, _ contents: Data = Data(count: 5)) throws {
        try contents.write(to: folder.appending(path: name))
    }

    /// The endings of the download's files.
    private func endings(_ name: String) throws -> [String] {
        try files().filter { $0.hasPrefix(name) }.map { String($0.dropFirst(name.count + 1)) }
    }

    private func damaged() throws -> [String] { try files().filter { $0.hasPrefix("downloads-damaged-") } }

    /// What is in `downloads.json`, for a test to change it as a build of the app wouldn't.
    private func changeRecords(_ change: (inout [[String: Any]]) -> Void) throws {
        var all = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(contentsOf: records)) as? [[String: Any]])
        change(&all)
        try JSONSerialization.data(withJSONObject: all).write(to: records)
    }

    private func wanted(_ episode: String = "one") -> Download.Wanted {
        Download.Wanted(
            episode: episode, details: Data("{\"id\":\"\(episode)\"}".utf8),
            address: URL(string: "https://media.example.com/\(episode).mp3")!, artwork: artwork
        )
    }

    private func start(_ episode: String = "one") throws -> DownloadTask {
        let task = try XCTUnwrap(store.start(wanted(episode))).task
        store.hasStarted(task)
        return task
    }

    /// iOS has fetched a file of this many bytes.
    private func finish(
        _ task: DownloadTask, status: Int = 200, bytes: Int = 1000, total: Int64? = 1000
    ) throws -> DownloadStore.Outcome {
        // A fresh URL per delivery keeps Foundation from reusing the previous file's cached size.
        let arrived = URL.temporaryDirectory.appending(path: "arrived-\(UUID().uuidString)")
        defer { try? FileManager.default.removeItem(at: arrived) }
        try Data(count: bytes).write(to: arrived)
        let address = URL(string: "https://cdn.example.com/a.mp3")
        let answer = DownloadAnswer(status: status, type: "audio/mpeg", address: address, total: total)
        return store.finished(task, file: arrived, answer: answer)
    }

    private func download(_ episode: String = "one") throws -> Download {
        try XCTUnwrap(try store.downloads().first { $0.wanted.episode == episode })
    }

    private func files() throws -> [String] {
        try FileManager.default.contentsOfDirectory(atPath: folder.path).sorted()
    }

    // MARK: - Private libraries

    func testDownloadRefusalsDistinguishReplacedCommandsFromStorageFailures() {
        XCTAssertEqual(DownloadAccess.refusal(DownloadAccess.replaced), "REPLACED")
        XCTAssertEqual(DownloadAccess.refusal(CocoaError(.fileWriteOutOfSpace)), "NO_SPACE")
        XCTAssertEqual(DownloadAccess.refusal(CocoaError(.fileReadNoPermission)), "UNAVAILABLE")
    }

    func testAdoptionMergesDownloadsAndRoutesUntaggedReportsOnlyToThatDirectory() throws {
        XCTAssertEqual(try finish(start()), .stored(bytes: 1000))
        store.keepArtwork(Data(count: 10), for: "one")
        let late = try start("two")
        XCTAssertEqual(try finish(start("both")), .stored(bytes: 1000))
        let root = folder.appending(path: "private")
        var protectedCopies: [URL] = []
        let libraries = DownloadLibraries(in: root) { protectedCopies.append($0) }
        try libraries.bind("original")
        let legacy = try XCTUnwrap(store)
        store = try XCTUnwrap(libraries.active)
        XCTAssertEqual(try finish(start("both"), bytes: 20, total: 20), .stored(bytes: 20))
        protectedCopies.removeAll()
        try libraries.adoptLegacy(legacy)
        XCTAssertTrue(protectedCopies.contains(try XCTUnwrap(store.copy(of: "one"))))
        XCTAssertTrue(protectedCopies.contains(try XCTUnwrap(store.artwork(at: artwork))))
        let reopened = DownloadLibraries(in: root)
        try reopened.bind("original")
        try reopened.adoptLegacy(legacy)
        store = try XCTUnwrap(reopened.active)
        _ = try store.check()
        XCTAssertEqual(try store.downloads().count, 3)
        XCTAssertEqual(try download("both").bytes, 20)
        let retained = try XCTUnwrap(store.copy(of: "both"))
        XCTAssertEqual(try Data(contentsOf: retained).count, 20)
        XCTAssertNotNil(store.copy(of: "one"))
        XCTAssertNotNil(store.artwork(at: artwork))
        let report = try XCTUnwrap(reopened.transfer(late.description))
        XCTAssertTrue(reopened.forReport(report) === store)
        XCTAssertEqual(try finish(report.task), .stored(bytes: 1000))
        XCTAssertNotNil(store.copy(of: "two"))
        try reopened.clear("original")
        try reopened.bind("second")
        XCTAssertNil(reopened.forReport(report))
        XCTAssertTrue(try XCTUnwrap(reopened.active).downloads().isEmpty)
    }

    func testLegacyFilesStaySeparateAndOnlyTheSameListenerCanReopenDownloads() throws {
        _ = try finish(start())
        let legacy = try XCTUnwrap(store.copy(of: "one"))
        let libraries = DownloadLibraries(in: folder)
        XCTAssertNil(libraries.active)
        try libraries.bind("first")
        store = try XCTUnwrap(libraries.active)
        XCTAssertTrue(try store.downloads().isEmpty)
        XCTAssertNil(store.copy(of: "one"))
        _ = try finish(start())
        store.keepArtwork(Data(count: 20), for: "one")
        let copy = try XCTUnwrap(store.copy(of: "one"))
        XCTAssertNotEqual(copy, legacy)

        let reopened = DownloadLibraries(in: folder)
        XCTAssertNil(reopened.active)
        try reopened.bind("second")
        XCTAssertTrue(try XCTUnwrap(reopened.active).downloads().isEmpty)
        XCTAssertNil(reopened.active?.artwork(at: artwork))
        XCTAssertNil(try reopened.active?.remove("one"))
        try reopened.bind(nil)
        XCTAssertNil(reopened.active)
        try reopened.bind("first")
        XCTAssertEqual(reopened.active?.copy(of: "one"), copy)
        XCTAssertNotNil(reopened.active?.artwork(at: artwork))
        XCTAssertEqual(try Data(contentsOf: legacy).count, 1000)
    }

    func testRestartDuringCleanupErasesAudioArtworkPartialFilesAndRecordsOnlyForThatListener() throws {
        _ = try finish(start())
        let legacy = try XCTUnwrap(store.copy(of: "one"))
        let libraries = DownloadLibraries(in: folder)
        try libraries.bind("second")
        store = try XCTUnwrap(libraries.active)
        _ = try finish(start())
        let other = try XCTUnwrap(store.copy(of: "one"))
        try libraries.bind("first")
        store = try XCTUnwrap(libraries.active)
        _ = try finish(start())
        store.keepArtwork(Data(count: 4), for: "one")
        let partial = try start("two")
        _ = store.stopped(partial, cancelled, isCancelled: true, bytes: 50, resumeData: Data(count: 50))
        let directory = try XCTUnwrap(store.copy(of: "one")).deletingLastPathComponent()
        try allow(0o500, at: folder)
        XCTAssertThrowsError(try libraries.clear("first"))
        XCTAssertNil(libraries.active)
        try allow(0o700, at: folder)

        let restarted = DownloadLibraries(in: folder)
        try restarted.clear("first")
        try restarted.clear("first")
        XCTAssertFalse(FileManager.default.fileExists(atPath: directory.path))
        try restarted.bind("first")
        XCTAssertTrue(try XCTUnwrap(restarted.active).downloads().isEmpty)
        try restarted.bind("second")
        XCTAssertEqual(restarted.active?.copy(of: "one"), other)
        XCTAssertEqual(try Data(contentsOf: legacy).count, 1000)
    }

    func testBackgroundCompletionBeforeBindingAndLateAfterAnotherListenerStartsTheSameEpisode() throws {
        let libraries = DownloadLibraries(in: folder)
        try libraries.bind("first")
        store = try XCTUnwrap(libraries.active)
        let id = try XCTUnwrap(libraries.library)
        let first = try start()
        let another = try start("two")
        let description = DownloadTransfer(id, first).description
        let report = try XCTUnwrap(DownloadTransfer(description))
        XCTAssertEqual(report.task, first)
        XCTAssertEqual(report.library, id)
        XCTAssertNil(DownloadTransfer(first.description))

        let restarted = DownloadLibraries(in: folder)
        store = try XCTUnwrap(restarted.forReport(report))
        XCTAssertEqual(try finish(report.task), .stored(bytes: 1000))
        XCTAssertNil(restarted.active)
        try restarted.bind("first")
        XCTAssertNotNil(restarted.active?.copy(of: "one"))
        var cancelled: UUID?
        try restarted.clear("first") { cancelled = $0 }
        XCTAssertEqual(cancelled, id)
        try restarted.bind("second")
        store = try XCTUnwrap(restarted.active)
        let current = try start("two")
        XCTAssertNil(restarted.forReport(DownloadTransfer(id, another)))
        XCTAssertTrue(store.isWanted(current))
        XCTAssertNil(store.copy(of: "two"))
        XCTAssertEqual(try finish(current), .stored(bytes: 1000))
        try restarted.bind("first")
        XCTAssertNil(restarted.forReport(report))
        XCTAssertNil(restarted.active?.copy(of: "one"))
    }

    // MARK: - Finishing

    func testAFinishedFileIsStoredProtectedAndFoundAtTheNextLaunch() throws {
        let task = try start()
        XCTAssertNil(store.copy(of: "one"))
        XCTAssertEqual(try finish(task), .stored(bytes: 1000))

        launch()
        let copy = try XCTUnwrap(store.copy(of: "one"))
        XCTAssertEqual(try Data(contentsOf: copy).count, 1000)
        XCTAssertEqual(copy.deletingLastPathComponent().path, folder.path)
        XCTAssertEqual(copy.pathExtension, "mp3")
        XCTAssertEqual(try download().state, .downloaded)
        XCTAssertEqual(try download().bytes, 1000)
        XCTAssertEqual(try download().wanted, wanted())
        for name in [folder.lastPathComponent, "downloads.json", copy.lastPathComponent] {
            XCTAssertTrue(protected.contains(name), name)
        }
        // The folder can be somewhere else once the app has been updated.
        let records = try String(contentsOf: folder.appending(path: "downloads.json"), encoding: .utf8)
        XCTAssertFalse(records.contains(folder.lastPathComponent))
    }

    func testAnAnswerThatIsNotTheFileFailsAndCanBeTriedAgain() throws {
        let task = try start()
        XCTAssertEqual(try finish(task, status: 404, total: nil), .failed(.unavailable))
        // The same task then ends with no error, which isn't a success.
        XCTAssertEqual(store.ended(task), .none)

        launch()
        XCTAssertEqual(try download().state, .failed)
        XCTAssertEqual(try download().reason, .unavailable)
        XCTAssertNil(store.copy(of: "one"))
        XCTAssertEqual(try finish(try start()), .stored(bytes: 1000))
        XCTAssertNil(try download().reason)
    }

    func testAFileCutShortIsNeverTakenAndStartsAgain() throws {
        let task = try start()
        store.received(900, of: 1000, for: task)
        XCTAssertEqual(try finish(task, bytes: 900), .interrupted)
        XCTAssertEqual(try download().bytes, 0)
        XCTAssertNil(try XCTUnwrap(store.start(wanted())).resumeData)
        XCTAssertNil(store.copy(of: "one"))
    }

    func testATaskThatEndsWithNoFileFails() throws {
        XCTAssertEqual(store.ended(try start()), .failed(.other))
        XCTAssertEqual(try download().state, .failed)
    }

    func testAFileThatAnEarlierLaunchCouldNotRecordIsReplaced() throws {
        let task = try start()
        try put("\(try download().name).mp3")
        XCTAssertEqual(try finish(task), .stored(bytes: 1000))
        XCTAssertEqual(try Data(contentsOf: try XCTUnwrap(store.copy(of: "one"))).count, 1000)
    }

    // MARK: - Files that have gone

    func testOneWhoseFileHasGoneIsLostIsToldOfOnceAndCanBeDownloadedAgain() throws {
        XCTAssertEqual(try finish(try start()), .stored(bytes: 1000))
        XCTAssertFalse(store.isLost(try download()))
        XCTAssertEqual(store.newlyLost(), [])
        try FileManager.default.removeItem(at: try XCTUnwrap(store.copy(of: "one")))

        launch()
        XCTAssertTrue(store.isLost(try download()))
        XCTAssertNil(store.copy(of: "one"))
        XCTAssertEqual(store.newlyLost(), ["one"])
        launch()
        XCTAssertEqual(store.newlyLost(), [])

        XCTAssertEqual(try finish(try start()), .stored(bytes: 1000))
        XCTAssertFalse(store.isLost(try download()))
        try FileManager.default.removeItem(at: try XCTUnwrap(store.copy(of: "one")))
        XCTAssertEqual(store.newlyLost(), ["one"])
    }

    func testOneThatIsNotWholeAnyMoreIsLostAndIsNeverTakenForANewOne() throws {
        _ = try finish(try start())
        let file = try XCTUnwrap(store.copy(of: "one"))
        try Data(count: 400).write(to: file)

        launch()
        XCTAssertTrue(store.isLost(try download()))
        XCTAssertNil(store.copy(of: "one"))
        // It is left there until the listener does something about it.
        XCTAssertTrue(try files().contains(file.lastPathComponent))

        _ = try start()
        launch()
        XCTAssertEqual(findings, [])
        XCTAssertEqual(try download().state, .downloading)
        XCTAssertFalse(try files().contains(file.lastPathComponent))
    }

    // MARK: - Starting, stopping and going on

    func testItIsInTheRecordsBeforeItsTaskIsStarted() throws {
        let task = try XCTUnwrap(store.start(wanted())).task
        launch()
        XCTAssertTrue(store.isWanted(task))
        XCTAssertEqual(try download().state, .downloading)
    }

    func testOneThatIsDownloadingOrDownloadedIsNotStartedAgain() throws {
        let task = try start()
        XCTAssertNil(try store.start(wanted()))
        _ = try finish(task)
        XCTAssertNil(try store.start(wanted()))
        XCTAssertEqual(try store.downloads().count, 1)
    }

    func testOneThatStoppedGoesOnFromWhatIOSGaveForThat() throws {
        let task = try start()
        store.received(400, of: 1000, for: task)
        let given = Data("go on from here".utf8)
        XCTAssertEqual(
            store.stopped(task, lostConnection, isCancelled: false, bytes: 350, resumeData: given), .interrupted
        )

        launch()
        XCTAssertEqual(try download().state, .interrupted)
        XCTAssertEqual(try download().bytes, 400)
        XCTAssertEqual(try download().total, 1000)
        let next = try XCTUnwrap(store.start(wanted()))
        XCTAssertEqual(next.resumeData, given)
        XCTAssertNotEqual(next.task, task)
        XCTAssertEqual(try download().bytes, 400)

        // iOS has it now, so it is never used for another.
        store.hasStarted(next.task)
        XCTAssertEqual(try endings(try download().name), ["record"])
        _ = store.stopped(next.task, cancelled, isCancelled: true, bytes: 500, resumeData: nil)
        XCTAssertEqual(try download().bytes, 0)
        XCTAssertNil(try XCTUnwrap(store.start(wanted())).resumeData)
    }

    func testWhatToGoOnFromLastsIfTheAppEndsBeforeItsTaskIsStarted() throws {
        let given = Data("go on from here".utf8)
        _ = store.stopped(try start(), lostConnection, isCancelled: false, bytes: 400, resumeData: given)
        let task = try XCTUnwrap(store.start(wanted())).task

        launch()
        XCTAssertEqual(store.missing(from: []), [task])
        XCTAssertEqual(store.cutOff(task), .interrupted)
        XCTAssertEqual(try download().bytes, 400)
        XCTAssertEqual(try XCTUnwrap(store.start(wanted())).resumeData, given)
    }

    func testTheNetworkAndIOSInterruptItButABadHostOrNoRoomFailIt() throws {
        func stopped(_ failure: Failure, isCancelled: Bool = false) throws -> DownloadStore.Outcome {
            store.stopped(try start(), failure, isCancelled: isCancelled, bytes: 10, resumeData: nil)
        }
        XCTAssertEqual(try stopped(lostConnection), .interrupted)
        // As when the app was closed from the app switcher.
        XCTAssertEqual(try stopped(cancelled, isCancelled: true), .interrupted)
        XCTAssertEqual(try stopped(Failure(URLError(.appTransportSecurityRequiresSecureConnection))), .failed(.other))
        XCTAssertEqual(try stopped(Failure(CocoaError(.fileWriteOutOfSpace))), .failed(.noSpace))
    }

    func testOneThatCannotGoOnFromWhatIOSGaveStartsAgainOnceAndCanThenFail() throws {
        let badData = Failure(CocoaError(.fileReadNoSuchFile))
        let given = Data("go on from here".utf8)
        _ = store.stopped(try start(), lostConnection, isCancelled: false, bytes: 400, resumeData: given)
        XCTAssertNil(try download().startsAgain)

        XCTAssertEqual(
            store.stopped(try start(), badData, isCancelled: false, bytes: 400, resumeData: nil), .interrupted
        )
        XCTAssertEqual(try download().startsAgain, true)
        XCTAssertEqual(try download().bytes, 0)

        let next = try XCTUnwrap(store.start(wanted()))
        XCTAssertNil(next.resumeData)
        XCTAssertNil(try download().startsAgain)
        XCTAssertEqual(
            store.stopped(next.task, badData, isCancelled: false, bytes: 0, resumeData: nil), .failed(.other)
        )
    }

    func testAHostThatHasNoMoreOfItHasItStartAgainOnlyIfItWasGoingOn() throws {
        XCTAssertEqual(try finish(try start(), status: 416, total: nil), .interrupted)
        XCTAssertNil(try download().startsAgain)

        let given = Data("go on from here".utf8)
        _ = store.stopped(try start(), lostConnection, isCancelled: false, bytes: 400, resumeData: given)
        XCTAssertEqual(try finish(try start(), status: 416, total: nil), .interrupted)
        XCTAssertEqual(try download().startsAgain, true)
    }

    func testHowMuchHasArrivedCanGoDownAsWhenIOSHasToStartAgain() throws {
        let task = try start()
        store.received(400, of: 1000, for: task)
        store.received(0, of: nil, for: task)
        XCTAssertEqual(try download().bytes, 0)
        XCTAssertEqual(try download().total, 1000)
    }

    // MARK: - Reports that come late, or never

    func testOneWithNoTaskLeftIsCutOffUnlessItsReportStillComes() throws {
        let task = try start()
        let other = try start("two")
        XCTAssertEqual(store.missing(from: [other]), [task])
        XCTAssertEqual(store.cutOff(task), .interrupted)
        XCTAssertEqual(store.missing(from: [other]), [])
        XCTAssertEqual(try finish(task), .stored(bytes: 1000))
        XCTAssertNotNil(store.copy(of: "one"))
        XCTAssertEqual(store.cutOff(task), .none)
    }

    func testWhatToGoOnFromIsKeptThoughItComesAfterItWasCutOff() throws {
        let task = try start()
        _ = store.cutOff(task)
        let given = Data("go on from here".utf8)
        XCTAssertEqual(store.stopped(task, cancelled, isCancelled: true, bytes: 300, resumeData: given), .interrupted)
        XCTAssertEqual(try download().bytes, 300)
        XCTAssertEqual(try XCTUnwrap(store.start(wanted())).resumeData, given)
    }

    func testAnEarlierTrysFailureIsPassedOverButItsWholeFileIsTaken() throws {
        let first = try start()
        _ = store.cutOff(first)
        let second = try start()
        XCTAssertEqual(store.stopped(first, cancelled, isCancelled: true, bytes: 5, resumeData: Data()), .none)
        XCTAssertEqual(try finish(first, status: 404), .none)
        XCTAssertTrue(store.isWanted(second))

        XCTAssertEqual(try finish(first), .stored(bytes: 1000))
        // So this one is to be cancelled, and whatever it reports changes nothing.
        XCTAssertFalse(store.isWanted(second))
        XCTAssertEqual(store.stopped(second, cancelled, isCancelled: true, bytes: 5, resumeData: nil), .none)
        XCTAssertEqual(try finish(second), .none)
        XCTAssertEqual(try download().state, .downloaded)
    }

    // MARK: - Removing

    func testRemovingLeavesNothingWhateverIOSReportsLater() throws {
        let task = try start()
        _ = try finish(task)
        store.keepArtwork(Data(count: 5), for: "one")
        XCTAssertEqual(try endings(try download().name), ["artwork", "mp3", "record"])

        let removal = try XCTUnwrap(store.remove("one"))
        XCTAssertEqual(removal.was, .downloaded)
        XCTAssertGreaterThanOrEqual(removal.bytes, 1005)
        XCTAssertEqual(try files(), ["downloads.json"])
        XCTAssertNil(store.copy(of: "one"))
        XCTAssertFalse(store.isWanted(task))
        XCTAssertEqual(try finish(task), .none)
        XCTAssertEqual(store.stopped(task, cancelled, isCancelled: true, bytes: 5, resumeData: Data()), .none)
        store.keepArtwork(Data(count: 5), for: "one")
        XCTAssertEqual(try files(), ["downloads.json"])
        launch()
        XCTAssertEqual(findings, [])
        XCTAssertEqual(try store.downloads(), [])
        XCTAssertNil(try store.remove("one"))
    }

    func testCancellingLeavesNothingThoughItFinishesMeanwhileOrWasInterrupted() throws {
        let task = try start()
        XCTAssertEqual(try store.remove("one")?.was, .downloading)
        XCTAssertEqual(store.missing(from: []), [])
        XCTAssertEqual(store.cutOff(task), .none)
        XCTAssertEqual(try finish(task), .none)
        XCTAssertEqual(try files(), ["downloads.json"])

        let given = Data("go on from here".utf8)
        _ = store.stopped(try start(), lostConnection, isCancelled: false, bytes: 400, resumeData: given)
        XCTAssertEqual(try store.remove("one")?.was, .interrupted)
        XCTAssertEqual(try files(), ["downloads.json"])
        XCTAssertNil(try XCTUnwrap(store.start(wanted())).resumeData)
    }

    func testRemovingDeletesNoOtherDownloadsFilesAndNothingElse() throws {
        _ = try finish(try start("one"))
        _ = try finish(try start("two"))
        let other = try download("two").name
        try put("something-else.mp3")

        _ = try store.remove("one")
        XCTAssertEqual(try endings(other), ["mp3", "record"])
        XCTAssertNotNil(store.copy(of: "two"))
        XCTAssertEqual(try files().count, 4)
    }

    func testOneWhoseFilesCannotBeDeletedIsKeptWithItsAudio() throws {
        _ = try finish(try start())
        try allow(0o500, at: folder)
        XCTAssertThrowsError(try store.remove("one"))
        XCTAssertNotNil(store.copy(of: "one"))
        try allow(0o700, at: folder)

        launch()
        XCTAssertEqual(findings, [])
        XCTAssertNotNil(store.copy(of: "one"))
        XCTAssertNotNil(try store.remove("one"))
        XCTAssertEqual(try files(), ["downloads.json"])
    }

    func testARemovalThatTheAppEndedInTheMiddleOfIsFinishedAtTheNextLaunch() throws {
        _ = try finish(try start("one"))
        let running = try start("two")
        _ = try finish(try start("three"))
        // It had marked two of them, and deleted one's audio.
        try changeRecords {
            $0[0]["isRemoved"] = true
            $0[1]["isRemoved"] = true
        }
        try FileManager.default.removeItem(at: try XCTUnwrap(store.copy(of: "one")))

        launch()
        XCTAssertEqual(findings.count, 2)
        guard case .removed("one", let first) = findings[0], case .removed("two", let second) = findings[1] else {
            return XCTFail("\(findings)")
        }
        XCTAssertEqual(first.was, .downloaded)
        XCTAssertEqual(second.was, .downloading)
        XCTAssertEqual(try store.downloads().map(\.wanted.episode), ["three"])
        XCTAssertNotNil(store.copy(of: "three"))
        XCTAssertEqual(try files().count, 3)
        // So its task is cancelled, and not taken if it finishes first.
        XCTAssertFalse(store.isWanted(running))
        XCTAssertEqual(try finish(running), .none)
    }

    func testRemovingOneLeavesTheOthersInTheOrderTheyWereAskedFor() throws {
        for episode in ["one", "two", "three"] { _ = try start(episode) }
        _ = store.cutOff(try download("one").task)
        _ = try start("one")
        _ = try store.remove("two")
        XCTAssertEqual(try store.downloads().map(\.wanted.episode), ["one", "three"])
    }

    // MARK: - Records

    func testRecordsThatCannotBeReadAreNotAnEmptyListAndNothingIsChanged() throws {
        _ = try finish(try start())
        let copy = try XCTUnwrap(store.copy(of: "one"))
        try put("\(UUID().uuidString).mp3")
        let before = try files()
        let contents = try Data(contentsOf: records)
        try allow(0o000, at: records)

        launch()
        XCTAssertThrowsError(try store.check())
        XCTAssertThrowsError(try store.downloads())
        XCTAssertThrowsError(try store.start(wanted("two")))
        XCTAssertThrowsError(try store.remove("one"))
        XCTAssertNil(store.copy(of: "one"))
        XCTAssertEqual(store.newlyLost(), [])
        XCTAssertEqual(try finish(DownloadTask(attempt: "not-one-of-ours", episode: "one")), .failed(.other))
        XCTAssertEqual(try files(), before)

        // As once the phone has been unlocked.
        try allow(0o600, at: records)
        XCTAssertEqual(try Data(contentsOf: records), contents)
        XCTAssertEqual(store.copy(of: "one"), copy)
    }

    func testDamagedRecordsAreSetAsideAndEveryDownloadIsRecovered() throws {
        _ = try finish(try start("one"))
        let running = try start("two")
        let given = Data("go on from here".utf8)
        _ = store.stopped(try start("three"), lostConnection, isCancelled: false, bytes: 400, resumeData: given)
        XCTAssertEqual(try finish(try start("four"), status: 404), .failed(.unavailable))
        let audio = try XCTUnwrap(store.copy(of: "one"))
        func byName() throws -> [Download] { try store.downloads().sorted { $0.name < $1.name } }
        let all = try byName()

        for contents in [Data("[{\"name\":".utf8), Data(), Data("{}".utf8)] {
            try contents.write(to: records)
            launch()
            XCTAssertEqual(findings, [.recovered(4)])
            XCTAssertEqual(try byName(), all)
            XCTAssertEqual(store.copy(of: "one"), audio)
            XCTAssertTrue(store.isWanted(running))
            XCTAssertTrue(try damaged().contains {
                try Data(contentsOf: folder.appending(path: $0)) == contents
            })
            // What is recovered is in the file from then on.
            launch()
            XCTAssertEqual(findings, [])
            XCTAssertEqual(try byName(), all)
        }
        XCTAssertEqual(try damaged().count, 3)
        XCTAssertTrue(protected.contains(try XCTUnwrap(try damaged().first)))
        XCTAssertEqual(try XCTUnwrap(store.start(wanted("three"))).resumeData, given)
    }

    func testRecordsThatHaveGoneAreRecoveredToo() throws {
        _ = try finish(try start())
        try FileManager.default.removeItem(at: records)
        launch()
        XCTAssertEqual(findings, [.recovered(1)])
        XCTAssertNotNil(store.copy(of: "one"))
        XCTAssertEqual(try damaged().count, 1)
    }

    func testOnceRecordsHaveBeenDamagedNoFileIsEverDeletedForHavingNone() throws {
        _ = try finish(try start("one"))
        _ = try finish(try start("two"))
        let audio = try XCTUnwrap(store.copy(of: "one"))
        // Nothing is left to say what this one is.
        try put("\(try download("one").name).record", Data("damaged too".utf8))
        try Data("damaged".utf8).write(to: records)

        for launches in 1...3 {
            launch()
            let leftAlone = DownloadStore.Finding.leftAlone(files: 2, bytes: 1011)
            XCTAssertEqual(findings, launches == 1 ? [.recovered(1), leftAlone] : [leftAlone])
            XCTAssertEqual(try Data(contentsOf: audio).count, 1000)
            XCTAssertNotNil(store.copy(of: "two"))
        }
        _ = try store.remove("two")
        try FileManager.default.removeItem(at: records)
        launch()
        XCTAssertEqual(try Data(contentsOf: audio).count, 1000)
    }

    func testIfDamagedRecordsCannotBeSetAsideOrACopyCannotBeReadNothingIsChanged() throws {
        _ = try finish(try start())
        let contents = Data("damaged".utf8)
        try contents.write(to: records)
        let copy = folder.appending(path: "\(try download().name).record")
        let before = try files()

        try allow(0o500, at: folder)
        launch()
        XCTAssertThrowsError(try store.downloads())
        try allow(0o700, at: folder)
        try allow(0o000, at: copy)
        launch()
        XCTAssertThrowsError(try store.downloads())
        XCTAssertEqual(try files(), before)
        XCTAssertEqual(try Data(contentsOf: records), contents)

        try allow(0o600, at: copy)
        launch()
        XCTAssertEqual(findings, [.recovered(1)])
        XCTAssertNotNil(store.copy(of: "one"))
    }

    func testARemovalIsNotUndoneByRecoveringTheRecords() throws {
        _ = try finish(try start("one"))
        _ = try finish(try start("two"))
        _ = try store.remove("one")
        try Data("damaged".utf8).write(to: records)
        launch()
        XCTAssertEqual(findings, [.recovered(1)])
        XCTAssertEqual(try store.downloads().map(\.wanted.episode), ["two"])
    }

    func testARecordThatCannotBeMadeOutIsKeptWithItsFilesAndTheRestCarryOn() throws {
        _ = try finish(try start("one"))
        _ = try finish(try start("two"))
        let audio = try XCTUnwrap(store.copy(of: "one"))
        // As a later build might have left it.
        try changeRecords { $0[0]["state"] = "somethingNew" }
        try put("\(UUID().uuidString).mp3")

        launch()
        XCTAssertEqual(findings.count, 1)
        guard case .leftAlone = findings.first else { return XCTFail("\(findings)") }
        XCTAssertEqual(try store.downloads().map(\.wanted.episode), ["two"])
        _ = try start("three")
        _ = try store.remove("two")

        XCTAssertEqual(try Data(contentsOf: audio).count, 1000)
        XCTAssertEqual(try damaged(), [])
        try changeRecords { all in
            XCTAssertEqual(all.count, 2)
            for index in all.indices where all[index]["state"] as? String == "somethingNew" {
                all[index]["state"] = "downloaded"
            }
        }
        launch()
        XCTAssertEqual(Set(try store.downloads().map(\.wanted.episode)), ["one", "three"])
        XCTAssertEqual(store.copy(of: "one"), audio)
    }

    func testRecordsFromBeforeTicket14CanBeReadAndAreGivenTheirCopies() throws {
        _ = try finish(try start())
        let name = try download().name
        try FileManager.default.removeItem(at: folder.appending(path: "\(name).record"))
        try changeRecords { all in
            let known = ["wanted", "name", "attempt", "state", "bytes", "total", "file", "reason"]
            all[0] = all[0].filter { known.contains($0.key) }
        }

        launch()
        XCTAssertEqual(findings, [])
        XCTAssertNotNil(store.copy(of: "one"))
        XCTAssertEqual(try endings(name), ["mp3", "record"])
        XCTAssertTrue(protected.contains("\(name).record"))
        try Data().write(to: records)
        launch()
        XCTAssertNotNil(store.copy(of: "one"))
    }

    // MARK: - Files with no record

    func testFilesWithNoRecordAreDeletedAtLaunchButOnlyOnesNamedAsADownloadsAre() throws {
        _ = try finish(try start("one"))
        let running = try start("two")
        let given = Data("go on from here".utf8)
        _ = store.stopped(try start("three"), lostConnection, isCancelled: false, bytes: 400, resumeData: given)
        for episode in ["one", "two", "three"] { store.keepArtwork(Data(count: 5), for: episode) }
        for other in ["notes.mp3", "something", "downloads.json.new", "1234.mp3"] { try put(other) }
        try FileManager.default.createDirectory(
            at: folder.appending(path: "\(UUID().uuidString).mp3"), withIntermediateDirectories: true
        )
        let before = try files()
        let gone = UUID().uuidString
        for ending in ["mp3", "resume", "artwork", "record"] { try put("\(gone).\(ending)") }

        launch()
        XCTAssertEqual(findings, [.deleted(files: 4, bytes: 20)])
        XCTAssertEqual(try files(), before)
        // One that finishes after the check is stored, and is safe at the next.
        XCTAssertEqual(try finish(running), .stored(bytes: 1000))
        launch()
        XCTAssertEqual(findings, [])
        XCTAssertNotNil(store.copy(of: "one"))
        XCTAssertNotNil(store.copy(of: "two"))
    }

    func testAudioWithItsOwnRecordIsTakenUpAgainAndNotDeleted() throws {
        _ = try finish(try start("one"))
        _ = try finish(try start("two"))
        try changeRecords { _ = $0.removeFirst() }

        launch()
        XCTAssertEqual(findings, [.recovered(1)])
        XCTAssertNotNil(store.copy(of: "one"))
        XCTAssertNotNil(store.copy(of: "two"))
        launch()
        XCTAssertEqual(findings, [])
        XCTAssertNotNil(store.copy(of: "one"))
    }

    func testAudioWithItsOwnRecordIsLeftOverOnlyOnceItsEpisodesOtherDownloadIsStored() throws {
        _ = try finish(try start())
        let earlier = try download().name
        try changeRecords { $0.removeAll() }
        // Without the check, so that it is downloaded under another name.
        store = DownloadStore(in: folder)
        let task = try start()
        XCTAssertNotEqual(try download().name, earlier)

        launch()
        XCTAssertEqual(findings, [])
        XCTAssertEqual(try endings(earlier), ["mp3", "record"])

        XCTAssertEqual(try finish(task), .stored(bytes: 1000))
        launch()
        guard case .deleted(files: 2, bytes: _) = findings.first else { return XCTFail("\(findings)") }
        XCTAssertEqual(try endings(earlier), [])
        XCTAssertNotNil(store.copy(of: "one"))
    }

    func testAFileThatWasStoredButNotRecordedIsTakenUpAtTheNextLaunch() throws {
        let task = try start("one")
        _ = try finish(task)
        let second = try start("two")
        _ = store.cutOff(second)
        // The app ended before either could be recorded.
        try changeRecords {
            $0[0]["state"] = "downloading"
            $0[0]["bytes"] = 0
            $0[0]["file"] = nil
        }
        try put("\(try download("two").name).m4a", Data(count: 700))

        launch()
        XCTAssertEqual(findings, [.stored(episode: "one", bytes: 1000), .stored(episode: "two", bytes: 700)])
        XCTAssertEqual(try Data(contentsOf: XCTUnwrap(store.copy(of: "one"))).count, 1000)
        XCTAssertEqual(store.copy(of: "two")?.pathExtension, "m4a")
        // So if it has a task, that is cancelled.
        XCTAssertFalse(store.isWanted(task))
        launch()
        XCTAssertEqual(findings, [])
        XCTAssertNotNil(store.copy(of: "two"))
    }

    private var offlineGrant: PreparedGrant {
        let manifest = PreparedManifest(version: 1, recordingId: "take",
            digest: "af5570f5a1810b7af78caf4bc70a660f0df51e42baf91d4de5b2328de0e83dfc",
            objectVersion: "v1", size: 8, format: "M4A", durationSeconds: 90,
            analysisVersion: "fixture", intervals: [])
        return PreparedGrant(manifest: manifest, url: URL(string: "https://example.com/audio?private")!,
                             expiresAt: Date().timeIntervalSince1970 + 300)
    }

    func testAdFreeMarkerRequiresAUsableEditedDownload() throws {
        func report(_ episode: String, verifying: Bool = false) throws -> [String: Any] {
            let item = try download(episode)
            return store.episodeReport(for: item, episode: ["id": episode], verifying: verifying)
        }
        let old = offlineGrant
        XCTAssertEqual(try finish(start("ordinary")), .stored(bytes: 1000))
        XCTAssertNil(try report("ordinary")["adFree"])
        let legacy = try XCTUnwrap(store.start(wanted("legacy"), prepared: old)).task
        XCTAssertEqual(try finish(legacy, bytes: 8, total: 8), .stored(bytes: 8))
        XCTAssertNil(try report("legacy")["adFree"])

        for id in ["edited", "no-cuts"] {
            let pin = PreparedManifest(version: 2, recordingId: id, digest: old.manifest.digest,
                objectVersion: id, size: 8, format: "M4A", durationSeconds: 90,
                analysisVersion: "fixture", intervals: [], timeline: id == "edited"
                    ? .init(sourceDurationSeconds: 95, removed: [.init(start: 2, end: 7)])
                    : .init(sourceDurationSeconds: 90, removed: []))
            let grant = PreparedGrant(manifest: pin, url: old.url, expiresAt: old.expiresAt)
            let task = try XCTUnwrap(store.start(wanted(id), prepared: grant)).task
            XCTAssertNil(try report(id)["adFree"])
            XCTAssertEqual(try finish(task, bytes: 8, total: 8), .stored(bytes: 8))
            XCTAssertEqual(try report(id)["adFree"] as? Bool, true)
            XCTAssertNil(try report(id, verifying: true)["adFree"])
        }
        launch()
        XCTAssertEqual(try report("no-cuts")["adFree"] as? Bool, true)
        let file = try XCTUnwrap(store.copy(of: "edited"))
        try Data(count: 8).write(to: file, options: .atomic)
        launch()
        XCTAssertEqual(try report("edited", verifying: true)["status"] as? String, "downloading")
        XCTAssertNil(try report("edited", verifying: true)["adFree"])
        let check = try XCTUnwrap(store.receiptChecks().first)
        XCTAssertTrue(store.accept(try XCTUnwrap(check.verify())))
        XCTAssertEqual(try report("edited")["adFree"] as? Bool, true)
        try FileManager.default.removeItem(at: file)
        XCTAssertEqual(try report("edited")["status"] as? String, "lost")
        XCTAssertNil(try report("edited")["adFree"])
    }

    func testOfflinePreparedRelaunchRechecksIntactAudioAfterFileMetadataChanges() throws {
        let grant = offlineGrant
        let task = try XCTUnwrap(store.start(wanted(), prepared: grant)).task
        XCTAssertEqual(try finish(task, bytes: 8, total: 8), .stored(bytes: 8))
        let file = try XCTUnwrap(store.copy(of: "one"))
        // Simulate an OS migration that preserves the bytes but changes the file identity.
        try Data(count: 8).write(to: file, options: .atomic)
        XCTAssertNil(store.localCopy(of: "one"))
        XCTAssertEqual(store.newlyLost(), ["one"])
        launch()
        XCTAssertNil(store.localCopy(of: "one"), "Launch must return before reading the entire audio file")
        let check = try XCTUnwrap(store.receiptChecks().first)
        XCTAssertTrue(store.accept(try XCTUnwrap(check.verify())))
        XCTAssertEqual(store.localCopy(of: "one")?.manifest, grant.manifest)
        XCTAssertNil(try download().isKnownLost)
        launch()
        XCTAssertEqual(store.localCopy(of: "one")?.url.lastPathComponent, file.lastPathComponent)
        XCTAssertTrue(store.receiptChecks().isEmpty)
        try Data("87654321".utf8).write(to: file, options: .atomic)
        launch()
        XCTAssertNil(try XCTUnwrap(store.receiptChecks().first).verify())
        XCTAssertNil(store.localCopy(of: "one"))
        XCTAssertEqual(store.newlyLost(), ["one"])
    }

    func testLateReceiptCheckCannotPromoteReplacedOrRemovedAudio() throws {
        let task = try XCTUnwrap(store.start(wanted(), prepared: offlineGrant)).task
        XCTAssertEqual(try finish(task, bytes: 8, total: 8), .stored(bytes: 8))
        let file = try XCTUnwrap(store.copy(of: "one"))
        try Data(count: 8).write(to: file, options: .atomic)
        launch()
        let pending = try XCTUnwrap(store.receiptChecks().first)
        let verified = try XCTUnwrap(pending.verify())
        try Data("87654321".utf8).write(to: file, options: .atomic)
        XCTAssertFalse(store.accept(verified))
        XCTAssertNil(store.localCopy(of: "one"))
        _ = try store.remove("one")
        XCTAssertFalse(store.accept(verified))
        XCTAssertNil(store.localCopy(of: "one"))
    }

    func testOfflinePreparedReceiptRejectsAChangedRecordingIdentityEvenWithTheSameDigest() throws {
        let task = try XCTUnwrap(store.start(wanted(), prepared: offlineGrant)).task
        XCTAssertEqual(try finish(task, bytes: 8, total: 8), .stored(bytes: 8))
        XCTAssertNotNil(store.localCopy(of: "one"))
        try changeRecords { records in
            guard var pin = records[0]["prepared"] as? [String: Any] else { return XCTFail("Missing transfer pin") }
            pin["recordingId"] = "other"
            records[0]["prepared"] = pin
        }
        launch()
        XCTAssertTrue(store.receiptChecks().isEmpty)
        XCTAssertNil(store.localCopy(of: "one"))
    }

    func testOfflinePreparedRecoveryChecksTheEntireFileBeforePublishingTheManifest() throws {
        let grant = offlineGrant
        let manifest = grant.manifest
        let valid = try XCTUnwrap(store.start(wanted("valid"), prepared: grant))
        _ = try XCTUnwrap(store.start(wanted("replaced"), prepared: grant))
        let interrupted = try download("replaced")
        // A crash after the move leaves only the in-progress record beside the audio.
        try put("\(interrupted.name).m4a", Data("87654321".utf8))
        try allow(0o000, at: records)
        launch()
        XCTAssertEqual(try finish(valid.task, bytes: 8, total: 8), .waiting)
        try allow(0o600, at: records)
        launch()
        XCTAssertNil(store.localCopy(of: "replaced"))
        XCTAssertEqual(store.localCopy(of: "valid")?.manifest, manifest)
        XCTAssertEqual(store.copy(of: "valid")?.pathExtension, "m4a")
    }

    func testOneThatFinishesWhileTheRecordsCannotBeReadIsKeptAndTakenUpOnceTheyCan() throws {
        let wanted = try start("one")
        let removed = try start("two")
        _ = try store.remove("two")
        try allow(0o000, at: records)
        launch()
        XCTAssertEqual(try finish(wanted), .waiting)
        XCTAssertEqual(try finish(removed), .waiting)
        XCTAssertEqual(try finish(try XCTUnwrap(DownloadTask("\(UUID().uuidString) one")), status: 404), .failed(.other))
        // The app ends, and is launched again with them still unreadable.
        launch()
        XCTAssertEqual(try endings(wanted.attempt), ["mp3"])
        XCTAssertTrue(protected.contains("\(wanted.attempt).mp3"))

        try allow(0o600, at: records)
        launch()
        XCTAssertEqual(findings, [.stored(episode: "one", bytes: 1000), .deleted(files: 1, bytes: 1000)])
        let copy = try XCTUnwrap(store.copy(of: "one"))
        XCTAssertEqual(try Data(contentsOf: copy).count, 1000)
        XCTAssertEqual(try endings(try download().name), ["mp3", "record"])
        XCTAssertEqual(try files().count, 3)
        launch()
        XCTAssertEqual(findings, [])
        XCTAssertEqual(store.copy(of: "one"), copy)
    }

    // MARK: - Writing

    func testIfItCannotBeRecordedItIsNotStarted() throws {
        _ = try store.downloads()
        // In the way of the records.
        try FileManager.default.createDirectory(
            at: folder.appending(path: "downloads.json/inside"), withIntermediateDirectories: true
        )
        XCTAssertThrowsError(try store.start(wanted()))
        XCTAssertEqual(try store.downloads(), [])
    }

    func testOneCanBeRemovedThoughThatCannotBeRecorded() throws {
        _ = try finish(try start())
        // In the way of the records, as a full phone would be.
        try FileManager.default.removeItem(at: records)
        try FileManager.default.createDirectory(
            at: folder.appending(path: "downloads.json/inside"), withIntermediateDirectories: true
        )
        XCTAssertNotNil(try store.remove("one"))
        XCTAssertEqual(try store.downloads(), [])
        XCTAssertEqual(try files(), ["downloads.json"])
    }

    // MARK: - Artwork

    func testSharedArtworkNeedsOneFetchAndSurvivesRemovingTheFirstDownload() throws {
        _ = try start("first")
        _ = try start("second")
        XCTAssertEqual(store.artworkToFetch(), [artwork])
        // A third episode joins while the first fetch is in flight.
        _ = try start("third")
        let photo = Data("picture".utf8)
        store.keepArtwork(photo, at: artwork)
        XCTAssertTrue(store.missingArtwork().isEmpty)
        _ = try store.remove("first")
        _ = try start("fourth")
        XCTAssertTrue(store.artworkToFetch().isEmpty)
        _ = try store.remove("second")
        _ = try store.remove("third")
        launch()
        let file = try XCTUnwrap(store.artwork(at: artwork))
        XCTAssertEqual(try Data(contentsOf: file), photo)
        _ = try store.remove("fourth")
        XCTAssertNil(store.artwork(at: artwork))
        // A result that arrives after removal cannot recreate a file.
        store.keepArtwork(photo, at: artwork)
        _ = try start("again")
        XCTAssertEqual(store.artworkToFetch(), [artwork])
    }

    func testOnlyActiveByteCountsCrossTheBridgeBetweenFullSnapshots() throws {
        let first = try start("one")
        XCTAssertEqual(try finish(first), .stored(bytes: 1000))
        let second = try start("two")
        let third = try start("three")
        XCTAssertTrue(store.received(40, of: 500, for: second))
        XCTAssertFalse(store.received(40, of: 500, for: second))
        XCTAssertTrue(store.received(15, of: nil, for: third))
        let progress = try store.transferProgress()
        XCTAssertEqual(progress.compactMap { $0["id"] as? String }, ["two", "three"])
        XCTAssertEqual(progress.compactMap { $0["bytes"] as? Int }, [40, 15])
        XCTAssertEqual(Set(progress[0].keys), ["id", "bytes", "total"])
        XCTAssertEqual(Set(progress[1].keys), ["id", "bytes"])
        // Deletion shifts the cached indices. A late callback cannot touch
        // the recording now in its old slot, or a retry with the same ID.
        _ = try store.remove("two")
        XCTAssertTrue(store.received(25, of: nil, for: third))
        XCTAssertFalse(store.received(100, of: 500, for: second))
        let retry = try start("two")
        XCTAssertFalse(store.received(200, of: 500, for: second))
        XCTAssertEqual(store.bytes(of: retry), 0)
        XCTAssertEqual(store.bytes(of: third), 25)
        XCTAssertTrue(store.isWanted(retry))
        XCTAssertEqual(try finish(third), .stored(bytes: 1000))
        XCTAssertEqual(try store.transferProgress().compactMap { $0["id"] as? String }, ["two"])
    }

    func testArtworkIsKeptWithTheDownloadAndFoundByItsAddress() throws {
        _ = try start()
        XCTAssertNil(store.artwork(at: artwork))
        XCTAssertEqual(store.missingArtwork().map(\.episode), ["one"])
        XCTAssertEqual(store.missingArtwork().map(\.address), [artwork])

        store.keepArtwork(Data("picture".utf8), for: "one")
        launch()
        XCTAssertEqual(store.missingArtwork().count, 0)
        let file = try XCTUnwrap(store.artwork(at: artwork))
        XCTAssertEqual(try Data(contentsOf: file), Data("picture".utf8))
        XCTAssertTrue(protected.contains(file.lastPathComponent))
        XCTAssertNil(store.artwork(at: URL(string: "https://cdn.example.com/other.jpg")!))
    }

    // MARK: - Tasks

    func testATaskIsKnownAgainByItsDescription() {
        let task = DownloadTask(attempt: "8D0F", episode: "0123-ab:cdef with a space")
        XCTAssertEqual(DownloadTask(task.description), task)
        XCTAssertNil(DownloadTask(nil))
        XCTAssertNil(DownloadTask("something-else"))
    }
}
