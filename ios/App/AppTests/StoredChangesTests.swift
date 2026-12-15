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

    func testSequenceAcknowledgementIsOnlyForTheAnsweredCheckpointAndSurvivesRestart() throws {
        let file = newFile()
        let changes = store(file)
        changes.episodeOwner = "A"
        changes.addSequence(42, episodeId: "one", podcastId: "show", at: noon)
        let first = try XCTUnwrap(try changes.read(owner: "A").first?["id"] as? String)
        changes.addSequence(5, episodeId: "one", podcastId: "show", at: noon)
        let rewind = try XCTUnwrap(try changes.read(owner: "A").last)
        let id = try XCTUnwrap(rewind["id"] as? String)
        let at = try XCTUnwrap(rewind["at"] as? Int)
        XCTAssertGreaterThan(at, Int(noon.timeIntervalSince1970 * 1000))
        let old = StoredChanges.SequenceState(podcastId: "show", episodeId: "one", position: 42, at: at - 1)
        try changes.reconcileSequence(owner: "A", state: old, answering: first)
        let winner = StoredChanges.SequenceState(podcastId: "show", episodeId: "two", position: 0,
                                                at: at + 10, sequenceState: "cleared")
        try changes.reconcileSequence(owner: "A", state: winner, answering: nil)
        try changes.reconcileSequence(owner: "B", state: winner, answering: id)
        XCTAssertTrue(try changes.read(owner: "B").isEmpty)
        XCTAssertEqual(try changes.read(owner: "A").last?["id"] as? String, id)
        try changes.reconcileSequence(owner: "A", state: winner, answering: id)
        let reopened = store(file)
        reopened.episodeOwner = "A"
        try reopened.reconcileSequence(owner: "A", state: old, answering: nil)
        let saved = try XCTUnwrap(try reopened.read(owner: "A").last)
        XCTAssertEqual(saved["sequenceState"] as? String, "cleared")
        XCTAssertEqual(saved["synced"] as? Bool, true)
        XCTAssertEqual(saved["episodeId"] as? String, "two")
    }

    func testSequenceReplaysDistinctDecisionsInOrderButCoalescesConsecutiveTicks() throws {
        let file = newFile()
        let changes = store(file)
        changes.episodeOwner = "A"
        changes.addSequence(1, episodeId: "one", podcastId: "show", at: noon)
        changes.addSequence(15, episodeId: "one", podcastId: "show", at: noon)
        changes.clearSequence("show")
        changes.addSequence(0, episodeId: "two", podcastId: "show", at: noon)
        let reopened = store(file)
        reopened.episodeOwner = "A"
        let pending = try reopened.read(owner: "A")
        XCTAssertEqual(pending.compactMap { $0["episodeId"] as? String }, ["one", "one", "two"])
        let id = try XCTUnwrap(pending.first?["id"] as? String)
        let at = try XCTUnwrap(pending.first?["at"] as? Int)
        let answer = StoredChanges.SequenceState(podcastId: "show", episodeId: "one", position: 15, at: at)
        try reopened.reconcileSequence(owner: "A", state: answer, answering: id)
        let remaining = try store(file).read(owner: "A")
        XCTAssertEqual(remaining.first?["sequenceState"] as? String, "cleared")
        XCTAssertEqual(remaining.last?["episodeId"] as? String, "two")
        XCTAssertNil(remaining.last?["synced"])
    }

    func testSequenceDoesNotRedateLocalPlaybackUsingAnotherDevicesClock() throws {
        let changes = store(newFile())
        changes.episodeOwner = "A"
        let at = Int(noon.timeIntervalSince1970 * 1000)
        let remote = StoredChanges.SequenceState(podcastId: "show", episodeId: "two", position: 10, at: at + 60000)
        try changes.reconcileSequence(owner: "A", state: remote, answering: nil)
        changes.addSequence(1, episodeId: "one", podcastId: "show", at: noon)
        XCTAssertEqual(try changes.read(owner: "A").last?["at"] as? Int, at)
    }

    /// Stores a place in the episode, this many seconds after noon.
    private func add(_ position: Double, in episode: String, to changes: StoredChanges, after seconds: Double = 0) {
        changes.addPosition(
            position, episodeId: episode, podcastId: "podcast of \(episode)", at: noon.addingTimeInterval(seconds)
        )
    }

    private func addFinished(_ position: Double, _ episode: String, to changes: StoredChanges, after seconds: Double) {
        changes.addFinished(
            position, episodeId: episode, podcastId: "podcast of \(episode)", at: noon.addingTimeInterval(seconds)
        )
    }

    private func addTaken(_ episode: String, to changes: StoredChanges, after seconds: Double = 0) {
        changes.addTaken(
            episodeId: episode, podcastId: "podcast of \(episode)", at: noon.addingTimeInterval(seconds)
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

    func testVerifiedUpgradeKeepsTheJournalAndDoesNotReassignOtherListeners() throws {
        let file = newFile()
        let original = store(file)
        add(101, in: "one", to: original)
        original.episodeOwner = "B"
        add(42, in: "one", to: original)
        let upgraded = store(file)
        try upgraded.adoptLegacy(owner: "A")
        try store(file).adoptLegacy(owner: "A")
        XCTAssertEqual(try store(file).read(owner: "A").compactMap { $0["position"] as? Double }, [101])
        XCTAssertEqual(try store(file).read(owner: "B").compactMap { $0["position"] as? Double }, [42])
        XCTAssertTrue(try store(file).read().isEmpty)
    }

    func testAnUnassignedEpisodeCannotBeReadByTheFirstListener() throws {
        let file = newFile()
        add(101, in: "one", to: store(file))
        XCTAssertTrue(try store(file).read(owner: "B").isEmpty)
        XCTAssertEqual(try given(store(file)), ["one position 101.0"])
    }

    func testEpisodePositionsQueueAndCleanupArePerListenerEvenForTheSameID() throws {
        let file = newFile()
        let changes = store(file)
        add(7, in: "one", to: changes)
        changes.episodeOwner = "A"
        add(98, in: "one", to: changes, after: 30)
        changes.episodeOwner = "B"
        add(43, in: "one", to: changes)
        addTaken("one", to: changes)
        XCTAssertEqual(changes.taken(except: []), ["one"])
        changes.episodeOwner = "A"
        XCTAssertTrue(changes.taken(except: []).isEmpty)
        XCTAssertEqual(try store(file).read(owner: "A").first?["position"] as? Double, 98)
        try changes.forget(podcastId: nil, owner: "A")
        let restarted = store(file)
        XCTAssertTrue(try restarted.read(owner: "A").isEmpty)
        XCTAssertEqual(try restarted.read(owner: "B").compactMap { $0["at"] as? Int }, [1794657600000, 1794657600000])
        XCTAssertEqual(try given(restarted), ["one position 7.0"])
    }

    func testBookChangesSurviveInOrderOnlyForTheirOwnerAndIndependentOfEpisodes() throws {
        let file = newFile()
        let changes = store(file)
        add(8, in: "one", to: changes, after: 30)
        changes.addBook("one", owner: "A", position: 120.25, finished: true, at: noon)
        changes.addBook("one", owner: "B", position: 81, finished: false, at: noon.addingTimeInterval(20))
        changes.addBook("one", owner: "A", position: 0, finished: false, at: noon.addingTimeInterval(1))

        let restarted = store(file)
        let books = try restarted.read(owner: "A").filter { $0["kind"] as? String == "book" }
        XCTAssertEqual(books.compactMap { $0["bookId"] as? String }, ["one", "one"])
        XCTAssertEqual(books.compactMap { $0["position"] as? Double }, [120.25, 0])
        XCTAssertEqual(books.compactMap { $0["finished"] as? Bool }, [true, false])
        XCTAssertEqual(books.compactMap { $0["at"] as? Int }, [1794657600000, 1794657601000])
        XCTAssertEqual(try given(restarted), ["one position 8.0"])
        XCTAssertEqual(try restarted.read(owner: "B").last?["position"] as? Double, 81)
    }

    func testOnlyTheAnsweredBookChangeIsReplacedAndTheWinnerSurvivesRestart() throws {
        let file = newFile()
        let changes = store(file)
        changes.addBook("one", owner: "A", position: 60, finished: false, at: noon)
        let first = try XCTUnwrap(try changes.read(owner: "A").first?["id"] as? String)
        changes.addBook("one", owner: "A", position: 8, finished: false, at: noon)
        let second = try XCTUnwrap(try changes.read(owner: "A").last?["id"] as? String)
        let winner = StoredChanges.BookState(bookId: "one", position: 90, finished: true, at: 1794657601000)
        try changes.reconcile(owner: "A", states: [winner], answering: first)
        XCTAssertEqual(try store(file).bookPlace("one", owner: "A")?.position, 8)
        XCTAssertEqual(try changes.read(owner: "A").count, 1)
        try changes.reconcile(owner: "A", states: [winner], answering: second)
        let restarted = store(file)
        XCTAssertEqual(try restarted.bookPlace("one", owner: "A")?.finished, true)
        XCTAssertEqual(try restarted.read(owner: "A").first?["synced"] as? Bool, true)
        XCTAssertNil(try restarted.bookPlace("one", owner: "B"))
    }

    func testRemoteClockDoesNotRedateAPendingChangeAfterRestart() throws {
        let file = newFile()
        let remote = StoredChanges.BookState(bookId: "one", position: 60, finished: false, at: 1794657601000)
        try store(file).reconcile(owner: "A", states: [remote], answering: nil)
        let restarted = store(file)
        restarted.addBook("one", owner: "A", position: 20, finished: false, at: noon)
        XCTAssertEqual(try restarted.read(owner: "A").last?["at"] as? Int, 1794657600000)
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

    func testReadsWhatEveryEarlierVersionStored() throws {
        let file = newFile()
        try FileManager.default.createDirectory(
            at: file.deletingLastPathComponent(), withIntermediateDirectories: true
        )
        // As ticket 09's builds wrote it: never change this line.
        let line = """
        {"id":"0B5E8F4C-6C0B-4B39-9E0E-6A1C1C0F5A11","at":1794657600000,"kind":"position","episodeId":"a",\
        "podcastId":"podcast of a","position":750.25}
        """
        try Data("\n\(line)\n\n".utf8).write(to: file)
        let changes = store(file)
        addTaken("b", to: changes)

        XCTAssertEqual(try given(changes), ["a position 750.25", "b taken"])
        XCTAssertEqual(try given(store(file)), ["a position 750.25", "b taken"])
        XCTAssertEqual(reported, [])
    }

    func testStoresWhatFinishedAndWhatWasTakenInOrderWithTheirTimes() throws {
        let file = newFile()
        let changes = store(file)
        add(3590, in: "a", to: changes)
        addFinished(3600.5, "a", to: changes, after: 10.25)
        addTaken("b", to: changes, after: 10.5)
        add(5, in: "b", to: changes, after: 15)
        addFinished(60, "b", to: changes, after: 70)

        let read = try store(file).read()
        XCTAssertEqual(try given(store(file)), [
            "a position 3590.0", "a finished 3600.5", "b taken", "b position 5.0", "b finished 60.0"
        ])
        XCTAssertEqual(read.compactMap { $0["at"] as? Int }, [0, 10_250, 10_500, 15_000, 70_000].map {
            1_794_657_600_000 + $0
        })
        XCTAssertEqual(read.compactMap { $0["podcastId"] as? String }, [
            "podcast of a", "podcast of a", "podcast of b", "podcast of b", "podcast of b"
        ])
    }

    func testKeepsAnEndThoughTheEpisodeIsMovedAndPlayedAgainAfterIt() throws {
        let file = newFile()
        let changes = store(file)
        addFinished(60, "a", to: changes, after: 0)
        add(30, in: "a", to: changes, after: 1)
        add(0, in: "a", to: changes, after: 2)
        addFinished(60, "a", to: changes, after: 62)
        add(10, in: "a", to: changes, after: 72)

        XCTAssertEqual(try given(store(file)), [
            "a finished 60.0", "a position 0.0", "a finished 60.0", "a position 10.0"
        ])
    }

    /// Otherwise, one sent after a later one to the same episode would lose to it.
    func testIsNeverMadeBeforeAnEarlierChangeToTheSameEpisode() throws {
        let file = newFile()
        let changes = store(file)
        add(3590, in: "a", to: changes, after: 10)
        add(5, in: "b", to: changes, after: 20)
        // It was heard of late, or the phone's clock has been put back.
        addFinished(3600, "a", to: changes, after: 8)
        addTaken("c", to: changes, after: 9)
        func times(_ changes: StoredChanges) throws -> [Int] {
            try changes.read().compactMap { $0["at"] as? Int }.map { ($0 - 1_794_657_600_000) / 1000 }
        }
        XCTAssertEqual(try times(changes), [10, 20, 10, 9])

        // The backend can have what has been removed, and what an earlier run stored can still be here.
        try changes.remove(Set(ids(changes).prefix(2)))
        addTaken("b", to: changes, after: 15)
        XCTAssertEqual(try times(changes), [10, 9, 20])
        let next = store(file)
        addTaken("a", to: next, after: 5)
        XCTAssertEqual(try times(next), [10, 9, 20, 10])
    }

    func testTellsWhatWasTakenEvenByAnEarlierRunOfTheAppButForWhatIsKnown() throws {
        let file = newFile()
        let earlier = store(file)
        addTaken("a", to: earlier)
        addFinished(60, "a", to: earlier, after: 1)
        addTaken("b", to: earlier)
        add(5, in: "b", to: earlier)
        let first = try XCTUnwrap(try ids(earlier).first)

        // The first thing that it is asked.
        XCTAssertEqual(store(file).taken(except: []), ["a", "b"])
        let changes = store(file)
        addTaken("c", to: changes)
        XCTAssertEqual(changes.taken(except: [first, "unknown"]), ["b", "c"])
        // Taken again since.
        addTaken("a", to: changes)
        XCTAssertEqual(changes.taken(except: [first]), ["a", "b", "c"])

        // The backend has them.
        try changes.remove(Set(ids(changes)))
        XCTAssertEqual(changes.taken(except: []), [])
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
        addFinished(60, "a", to: changes, after: 1)
        addTaken("a", to: changes, after: 2)
        add(2, in: "b", to: changes)
        addFinished(60, "b", to: changes, after: 1)
        addTaken("b", to: changes, after: 2)

        try changes.forget(podcastId: "podcast of a")
        XCTAssertEqual(try given(store(file)), ["b position 2.0", "b finished 60.0", "b taken"])
        XCTAssertEqual(changes.taken(except: []), ["b"])

        try changes.forget(podcastId: nil)
        XCTAssertEqual(try given(store(file)), [])
        XCTAssertEqual(changes.taken(except: []), [])
        add(3, in: "c", to: changes)
        XCTAssertEqual(try given(store(file)), ["c position 3.0"])
    }

    func testLosesOnlyAChangeThatWasCutShort() throws {
        let file = newFile()
        add(1, in: "a", to: store(file))
        try append("\n{\"id\":\"cut short\",\"at\":17946", to: file)
        let changes = store(file)
        add(2, in: "b", to: changes)

        XCTAssertEqual(reported, ["listening change cut short"])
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
