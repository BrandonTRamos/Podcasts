import XCTest

final class LogFileTests: XCTestCase {
    private let folder = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
    private var file: URL { folder.appending(path: "log.jsonl") }
    private let start = Date(timeIntervalSince1970: 1_000)

    override func setUpWithError() throws {
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    }

    override func tearDownWithError() throws {
        try? FileManager.default.setAttributes([.posixPermissions: 0o700], ofItemAtPath: folder.path)
        try FileManager.default.removeItem(at: folder)
    }

    private func texts(_ log: LogFile) throws -> [String] {
        try log.read().lines.map(\.text)
    }

    private func size() throws -> Int {
        try Data(contentsOf: file).count
    }

    func testKeepsLinesInOrderAcrossLaunchesWhateverTheirTimes() throws {
        let first = LogFile(at: file)
        first.add("one", episode: "episode-1", at: start + 0.25)
        first.add("two", episode: nil, at: start - 60)
        let second = LogFile(at: file)
        second.add("three", episode: nil, at: start)

        let contents = try second.read()

        XCTAssertEqual(contents.log, try first.read().log)
        XCTAssertEqual(contents.lines, [
            .init(number: 1, at: 1_000_250, text: "one", episode: "episode-1"),
            .init(number: 2, at: 940_000, text: "two", episode: nil),
            .init(number: 3, at: 1_000_000, text: "three", episode: nil)
        ])
    }

    func testLetsGoOfLinesOnceStoredAndNeverUsesTheirNumbersAgain() throws {
        let first = LogFile(at: file)
        for text in ["one", "two", "three"] { first.add(text, episode: nil, at: start) }
        let log = try first.read().log
        try first.stored(log: log, through: 2)
        XCTAssertEqual(try texts(first), ["three"])
        try first.stored(log: log, through: 3)
        // Late, or from a page before.
        try first.stored(log: log, through: 1)

        let second = LogFile(at: file)
        XCTAssertEqual(try texts(second), [])
        second.add("four", episode: nil, at: start)
        XCTAssertEqual(try second.read().lines.map(\.number), [4])
        XCTAssertEqual(try second.read().log, log)
    }

    func testKeepsWhatWasStoredFromAnotherNumbering() throws {
        let log = LogFile(at: file)
        log.add("one", episode: nil, at: start)
        try log.stored(log: "another", through: 1)
        XCTAssertEqual(try texts(log), ["one"])
        // Told of lines that it doesn't have, it still counts on from those it has.
        try log.stored(log: log.read().log, through: 50)
        log.add("two", episode: nil, at: start)
        XCTAssertEqual(try log.read().lines.map(\.number), [2])
    }

    func testKeepsToItsLimitWithTheNewestLinesAndSaysHowManyWent() throws {
        let log = LogFile(at: file, limit: 4_000)
        for number in 1...500 {
            log.add("line \(number)", episode: nil, at: start)
            XCTAssertLessThanOrEqual(try size(), 4_000)
        }

        let lines = try LogFile(at: file, limit: 4_000).read().lines

        XCTAssertEqual(lines.last?.text, "line 500")
        XCTAssertEqual(lines.last?.number, 500)
        let dropped = 500 - (lines.count - 1)
        XCTAssertGreaterThan(dropped, 0)
        XCTAssertEqual(lines.first?.text, "lines dropped to save space count=\(dropped)")
        XCTAssertEqual(lines.map(\.number), Array(dropped...500))

        try log.stored(log: log.read().log, through: 500)
        log.add("after", episode: nil, at: start)
        XCTAssertEqual(try texts(log), ["after"])
    }

    func testPassesOverALineThatWasCutShortAndWritesWholeOnesAfterIt() throws {
        LogFile(at: file).add("one", episode: nil, at: start)
        let handle = try FileHandle(forWritingTo: file)
        try handle.seekToEnd()
        try handle.write(contentsOf: Data(#"{"number":2,"at":1"#.utf8))
        try handle.close()

        LogFile(at: file).add("two", episode: nil, at: start)

        XCTAssertEqual(try texts(LogFile(at: file)), ["one", "two"])
    }

    func testStartsANewNumberingIfItsOwnIsLost() throws {
        let first = LogFile(at: file)
        first.add("one", episode: nil, at: start)
        let before = try first.read().log
        try Data("not JSON\n".utf8).write(to: file)

        let second = LogFile(at: file)
        second.add("two", episode: nil, at: start)

        XCTAssertEqual(try texts(second), ["two"])
        XCTAssertNotEqual(try second.read().log, before)
    }

    func testNeverReplacesAFileThatItCannotReadAndAddsToItOnceItCan() throws {
        LogFile(at: file).add("one", episode: nil, at: start)
        // As before the phone is first unlocked.
        try FileManager.default.setAttributes([.posixPermissions: 0o000], ofItemAtPath: file.path)
        let log = LogFile(at: file)
        log.add("two", episode: nil, at: start)
        XCTAssertThrowsError(try log.read())

        try FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: file.path)
        log.add("three", episode: nil, at: start)

        XCTAssertEqual(try texts(log), ["one", "two", "three"])
        XCTAssertEqual(try texts(LogFile(at: file)), ["one", "two", "three"])
    }

    func testGivesOutNoLineThatIsNotInTheFile() throws {
        // No file can be made in the folder, so a number given out could be used again at the next launch.
        try FileManager.default.setAttributes([.posixPermissions: 0o500], ofItemAtPath: folder.path)
        let log = LogFile(at: file)
        log.add("one", episode: nil, at: start)
        XCTAssertThrowsError(try log.read())

        try FileManager.default.setAttributes([.posixPermissions: 0o700], ofItemAtPath: folder.path)
        XCTAssertEqual(try texts(log), ["one"])
        XCTAssertEqual(try texts(LogFile(at: file)), ["one"])
    }

    func testProtectsTheFileWheneverItIsReplaced() throws {
        var protected: [String] = []
        let log = LogFile(at: file) { protected.append($0.lastPathComponent) }
        log.add("one", episode: nil, at: start)
        let made = protected.filter { $0 == "log.jsonl" }.count
        XCTAssertGreaterThan(made, 0)
        try log.stored(log: log.read().log, through: 1)
        XCTAssertGreaterThan(protected.filter { $0 == "log.jsonl" }.count, made)
    }
}
