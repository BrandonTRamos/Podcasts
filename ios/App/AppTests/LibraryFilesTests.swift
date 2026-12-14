import XCTest

/// Private libraries: a new account cannot claim an upgrade or receive an older background transfer.
@MainActor
final class LibraryFilesTests: XCTestCase {
    private func newFiles() throws -> LibraryFiles {
        let root = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
        addTeardownBlock { try FileManager.default.removeItem(at: root) }
        return LibraryFiles(root: root)
    }

    func testInterruptedCopyKeepsUnknownFieldsAndNeverResurrectsAcknowledgedChanges() throws {
        let files = try newFiles()
        let name = "listening-changes.jsonl"
        let bytes = Data(#"{"kind":"position","id":"first","episodeId":"episode","podcastId":"show","at":5000,"position":326,"future":{"rate":2}}"#.utf8)
        try bytes.write(to: files.root.appending(path: name))
        let guest = try files.open("birch", original: false, verified: true)
        XCTAssertFalse(FileManager.default.fileExists(atPath: guest.appending(path: name).path))
        XCTAssertThrowsError(try files.open("cedar", original: true, verified: false))
        let destination = files.folder("cedar").appending(path: name)
        try bytes.write(to: destination)
        let owner = try files.open("cedar", original: true, verified: true)
        XCTAssertEqual(try Data(contentsOf: owner.appending(path: name)), bytes)
        XCTAssertThrowsError(try files.open("birch", original: true, verified: true))
        let journal = StoredChanges(file: destination) { _, _ in XCTFail("Journal error") }
        try journal.remove(["first"])
        let restarted = try LibraryFiles(root: files.root).open("cedar", original: true, verified: false)
        XCTAssertEqual(try Data(contentsOf: restarted.appending(path: name)), Data())
    }

    func testInterruptedLogoutBlocksBothLibrariesUntilOnlyItsOwnCleanupCompletes() throws {
        let files = try newFiles()
        let owner = try files.open("cedar", original: true, verified: true)
        let guest = try files.open("birch", original: false, verified: true)
        func journal(_ folder: URL) -> StoredChanges {
            StoredChanges(file: folder.appending(path: "listening-changes.jsonl")) { _, _ in XCTFail("Journal error") }
        }
        for (folder, position) in [(owner, 122.5), (guest, 314.0)] {
            journal(folder).addPosition(position, episodeId: "same", podcastId: "show", at: Date())
        }
        try files.prepare("birch")
        let again = LibraryFiles(root: files.root)
        XCTAssertEqual(try again.pending(), "birch")
        XCTAssertThrowsError(try again.open("cedar", original: true, verified: true))
        XCTAssertThrowsError(try again.open("birch", original: false, verified: true))
        XCTAssertThrowsError(try again.finish("cedar"))
        try journal(guest).forget(podcastId: nil)
        try again.finish("birch")
        XCTAssertTrue(try journal(guest).read().isEmpty)
        XCTAssertEqual(try journal(owner).read().first?["position"] as? Double, 122.5)
    }

    func testBackgroundLabelsKeepTheOldPartitionAndRefuseMalformedOwners() throws {
        let task = DownloadTask(attempt: UUID().uuidString, episode: "show:episode")
        XCTAssertEqual(try XCTUnwrap(LibraryTask(task.description)).key, "legacy")
        let guest = LibraryTask(key: LibraryFiles.key("birch"), task: task)
        let delivered = try XCTUnwrap(LibraryTask(guest.description))
        XCTAssertEqual(delivered.task, task)
        XCTAssertNotEqual(delivered.key, "legacy")
        XCTAssertNotEqual(delivered.key, LibraryFiles.key("cedar"))
        XCTAssertNil(LibraryTask("v2:../:\(task.description)"))
    }
}
