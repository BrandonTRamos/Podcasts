import XCTest

final class DownloadStoreTests: XCTestCase {
    private let folder = URL.temporaryDirectory.appending(path: "downloads-\(UUID().uuidString)")
    private let arrived = URL.temporaryDirectory.appending(path: "arrived-\(UUID().uuidString)")
    private let artwork = URL(string: "https://cdn.example.com/artwork.jpg")!
    private let cancelled = Failure(URLError(.cancelled))
    private let lostConnection = Failure(URLError(.networkConnectionLost))
    private var protected: [String] = []
    private var store: DownloadStore!

    override func setUp() {
        launch()
    }

    override func tearDown() {
        try? FileManager.default.removeItem(at: folder)
        try? FileManager.default.removeItem(at: arrived)
    }

    /// The app is launched, with what is in the folder.
    private func launch() {
        store = DownloadStore(in: folder) { [weak self] in self?.protected.append($0.lastPathComponent) }
        _ = try? store.downloads()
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
        try Data(count: 5).write(to: folder.appending(path: "\(try download().name).mp3"))
        XCTAssertEqual(try finish(task), .stored(bytes: 1000))
        XCTAssertEqual(try Data(contentsOf: try XCTUnwrap(store.copy(of: "one"))).count, 1000)
    }

    func testACopyThatHasGoneIsNotOneToPlay() throws {
        XCTAssertEqual(try finish(try start()), .stored(bytes: 1000))
        try FileManager.default.removeItem(at: try XCTUnwrap(store.copy(of: "one")))
        XCTAssertNil(store.copy(of: "one"))
        XCTAssertNotNil(try store.start(wanted()))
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
        XCTAssertEqual(try files(), ["downloads.json"])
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
        XCTAssertEqual(try files().count, 3)

        try store.remove("one")
        XCTAssertEqual(try files(), ["downloads.json"])
        XCTAssertNil(store.copy(of: "one"))
        XCTAssertFalse(store.isWanted(task))
        XCTAssertEqual(try finish(task), .none)
        XCTAssertEqual(store.stopped(task, cancelled, isCancelled: true, bytes: 5, resumeData: Data()), .none)
        store.keepArtwork(Data(count: 5), for: "one")
        XCTAssertEqual(try files(), ["downloads.json"])
        launch()
        XCTAssertEqual(try store.downloads(), [])
    }

    func testRemovingOneLeavesTheOthersInTheOrderTheyWereAskedFor() throws {
        for episode in ["one", "two", "three"] { _ = try start(episode) }
        _ = store.cutOff(try download("one").task)
        _ = try start("one")
        try store.remove("two")
        XCTAssertEqual(try store.downloads().map(\.wanted.episode), ["one", "three"])
    }

    // MARK: - Records

    func testRecordsThatCannotBeReadAreNotAnEmptyListAndAreLeftAlone() throws {
        _ = try finish(try start())
        let records = folder.appending(path: "downloads.json")
        let before = Data("not records".utf8)
        try before.write(to: records)

        launch()
        XCTAssertThrowsError(try store.downloads())
        XCTAssertThrowsError(try store.start(wanted("two")))
        XCTAssertThrowsError(try store.remove("one"))
        XCTAssertNil(store.copy(of: "one"))
        XCTAssertEqual(try finish(DownloadTask(attempt: "a", episode: "one")), .failed(.other))
        XCTAssertEqual(try Data(contentsOf: records), before)
        XCTAssertEqual(try files().count, 2)
    }

    func testIfItCannotBeRecordedItIsNotStarted() throws {
        _ = try store.downloads()
        // In the way of the records.
        try FileManager.default.createDirectory(
            at: folder.appending(path: "downloads.json/inside"), withIntermediateDirectories: true
        )
        XCTAssertThrowsError(try store.start(wanted()))
        XCTAssertEqual(try store.downloads(), [])
    }

    // MARK: - Artwork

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
