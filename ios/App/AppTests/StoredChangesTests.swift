import XCTest

@MainActor
final class StoredChangesTests: XCTestCase {
    private let noon = Date(timeIntervalSince1970: 1_794_657_600)

    /// A file in a new folder of its own, which is removed afterwards. Neither is there yet.
    private func newFile() -> URL {
        let folder = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
        addTeardownBlock { try? FileManager.default.removeItem(at: folder) }
        return folder.appending(path: "changes.jsonl")
    }

    /// What went wrong, oldest first.
    private var reported: [String] = []

    private func store(_ file: URL) -> StoredChanges {
        StoredChanges(file: file) { [weak self] what, failure in
            self?.reported.append([what.description, failure?.summary].compactMap { $0 }.joined(separator: ": "))
        }
    }

    /// Stores a place in the episode, this many seconds after noon.
    private func add(_ position: Double, in episode: String, to changes: StoredChanges, after seconds: Double = 0) {
        changes.addPosition(
            position, episodeId: episode, podcastId: "podcast of \(episode)", at: noon.addingTimeInterval(seconds)
        )
    }

    /// Adds this to the end of the file, as it is.
    private func append(_ text: String, to file: URL) throws {
        let handle = try FileHandle(forWritingTo: file)
        try handle.seekToEnd()
        try handle.write(contentsOf: Data(text.utf8))
        try handle.close()
    }

    /// Each change's episode, kind and position, such as "a position 60.0", as JavaScript would be given them.
    private func given(_ changes: StoredChanges) throws -> [String] {
        try changes.read().map { change in
            let words = [change["episodeId"] as? String, change["kind"] as? String]
            let position = (change["position"] as? Double).map { "\($0)" }
            return (words + [position]).compactMap { $0 }.joined(separator: " ")
        }
    }

    private func ids(_ changes: StoredChanges) throws -> [String] {
        try changes.read().compactMap { $0["id"] as? String }
    }

    private func finished(_ id: String, _ episode: String) -> String {
        """
        {"id":"\(id)","at":1794657601000,"kind":"finished","episodeId":"\(episode)","podcastId":"podcast of \(episode)",\
        "reason":{"of":["a later version"]}}
        """
    }

    func testOutlastsTheAppToTheDigitWithTheTimeItWasMade() throws {
        let file = newFile()
        add(750.123456789012, in: "a", to: store(file), after: 1.5)

        let change = try XCTUnwrap(try store(file).read().first)
        XCTAssertEqual(change["kind"] as? String, "position")
        XCTAssertEqual(change["episodeId"] as? String, "a")
        XCTAssertEqual(change["podcastId"] as? String, "podcast of a")
        XCTAssertEqual(change["position"] as? Double, 750.123456789012)
        XCTAssertEqual(change["at"] as? Int, 1_794_657_601_500)
    }

    func testAPlaceReplacesOnlyTheOneDirectlyBeforeItInTheSameEpisode() throws {
        let file = newFile()
        let changes = store(file)
        add(1, in: "a", to: changes)
        add(2, in: "a", to: changes)
        add(3, in: "b", to: changes)
        add(4, in: "a", to: changes)

        let expected = ["a position 2.0", "b position 3.0", "a position 4.0"]
        XCTAssertEqual(try given(changes), expected)
        XCTAssertEqual(try given(store(file)), expected)
    }

    func testNeverReplacesOrReordersOtherKinds() throws {
        let file = newFile()
        add(1, in: "a", to: store(file))
        try append(finished("later", "a") + "\n", to: file)
        let changes = store(file)
        add(2, in: "a", to: changes)
        add(3, in: "a", to: changes)

        XCTAssertEqual(try given(changes), ["a position 1.0", "a finished", "a position 3.0"])
    }

    func testKeepsAllThatALaterVersionOfTheAppStored() throws {
        let file = newFile()
        add(1, in: "a", to: store(file))
        try append(finished("later", "b") + "\n", to: file)
        let changes = store(file)
        let first = try XCTUnwrap(try ids(changes).first)
        try changes.remove([first])

        let kept = try store(file).read()
        XCTAssertEqual(kept.count, 1)
        XCTAssertEqual(kept.first?["id"] as? String, "later")
        XCTAssertEqual((kept.first?["reason"] as? [String: [String]])?["of"], ["a later version"])
    }

    func testRemovesTheChangesNamedAndNoOthers() throws {
        let file = newFile()
        let changes = store(file)
        add(1, in: "a", to: changes)
        add(2, in: "b", to: changes)
        let read = try ids(changes)
        // Made after JavaScript read them. The first replaces one that it read.
        add(3, in: "b", to: changes)
        add(4, in: "c", to: changes)
        try changes.remove(Set(read))
        add(5, in: "d", to: changes)

        let expected = ["b position 3.0", "c position 4.0", "d position 5.0"]
        XCTAssertEqual(try given(changes), expected)
        XCTAssertEqual(try given(store(file)), expected)
    }

    func testForgetsOnePodcastsChangesOrAllOfThem() throws {
        let file = newFile()
        let changes = store(file)
        add(1, in: "a", to: changes)
        add(2, in: "b", to: changes)

        try changes.forget(podcastId: "podcast of a")
        XCTAssertEqual(try given(store(file)), ["b position 2.0"])

        try changes.forget(podcastId: nil)
        XCTAssertEqual(try given(store(file)), [])
        add(3, in: "c", to: changes)
        XCTAssertEqual(try given(store(file)), ["c position 3.0"])
    }

    func testLosesOnlyAChangeThatWasCutShort() throws {
        let file = newFile()
        add(1, in: "a", to: store(file))
        try append("\n{\"id\":\"cut short\",\"at\":17946", to: file)
        let changes = store(file)
        add(2, in: "b", to: changes)

        XCTAssertEqual(reported, ["a listening change was cut short"])
        XCTAssertEqual(try given(store(file)), ["a position 1.0", "b position 2.0"])
    }

    func testReadsAChangeWrittenTwiceOnce() throws {
        let file = newFile()
        add(1, in: "a", to: store(file))
        try append(finished("twice", "b") + "\n" + finished("twice", "b") + "\n", to: file)

        XCTAssertEqual(try given(store(file)), ["a position 1.0", "b finished"])
    }

    func testDoesNotTakeAFileThatCannotBeReadForAnEmptyOne() throws {
        let file = newFile()
        add(1, in: "a", to: store(file))
        let files = FileManager.default
        // As before the phone is first unlocked after a restart.
        try files.setAttributes([.posixPermissions: 0], ofItemAtPath: file.path)
        let changes = store(file)
        add(2, in: "b", to: changes)
        XCTAssertThrowsError(try changes.read())
        XCTAssertThrowsError(try changes.remove(["unknown"]))

        try files.setAttributes([.posixPermissions: 0o600], ofItemAtPath: file.path)
        let expected = ["a position 1.0", "b position 2.0"]
        XCTAssertEqual(try given(changes), expected)
        XCTAssertEqual(try given(store(file)), expected)
    }

    func testKeepsWhatCouldNotBeWrittenUntilItCanBe() throws {
        let file = newFile()
        let files = FileManager.default
        let folder = file.deletingLastPathComponent()
        // Where its folder should be.
        try Data().write(to: folder)
        let changes = store(file)
        add(1, in: "a", to: changes)
        add(2, in: "b", to: changes)
        // Once, though it was tried twice.
        XCTAssertEqual(reported.count, 1)
        XCTAssertTrue(reported.first?.hasPrefix("listening changes not ") == true)

        try files.removeItem(at: folder)
        add(3, in: "c", to: changes)
        XCTAssertEqual(reported.count, 1)
        XCTAssertEqual(try given(store(file)), ["a position 1.0", "b position 2.0", "c position 3.0"])
    }

    func testDoesNotGrowAsPlacesReplaceEachOther() throws {
        let file = newFile()
        add(1, in: "a", to: store(file))
        try append(finished("kept", "a") + "\n", to: file)
        let changes = store(file)
        for position in 2...600 { add(Double(position), in: "b", to: changes) }

        let size = try XCTUnwrap(try file.resourceValues(forKeys: [.fileSizeKey]).fileSize)
        XCTAssertLessThan(size, StoredChanges.longest + 1000)
        XCTAssertEqual(
            try given(store(file)), ["a position 1.0", "a finished", "b position 600.0"]
        )
    }

    func testIsNotBackedUpThoughWrittenAfresh() throws {
        let file = newFile()
        let changes = store(file)
        func isExcluded() throws -> Bool? {
            try URL(filePath: file.path).resourceValues(forKeys: [.isExcludedFromBackupKey]).isExcludedFromBackup
        }
        add(1, in: "a", to: changes)
        XCTAssertEqual(try isExcluded(), true)
        try changes.remove(Set(ids(changes)))
        XCTAssertEqual(try isExcluded(), true)
    }
}
