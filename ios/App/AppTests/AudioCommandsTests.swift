import XCTest

final class AudioCommandsTests: XCTestCase {
    private final class Plugin {}

    private let plugin = Plugin()
    private var commands = AudioCommands<Plugin>()

    override func setUp() {
        commands.connect(plugin)
    }

    func testConfigurationRequiresTheCurrentPageAndListenerWithoutAcknowledgingPlayback() {
        _ = commands.take("play", from: plugin, for: "one", loaded: "one")
        XCTAssertEqual(commands.configuration(from: plugin, owner: "A", active: "A"), .apply(owner: "A"))
        for missing: String? in [nil, ""] {
            XCTAssertEqual(commands.configuration(from: plugin, owner: missing, active: "A"),
                           .reject(message: "Missing owner", code: "INVALID"))
        }
        for other: String? in [nil, "B"] {
            XCTAssertEqual(commands.configuration(from: plugin, owner: "A", active: other),
                           .reject(message: "Account changed", code: "OWNER_MISMATCH"))
        }
        let next = Plugin()
        commands.connect(next)
        XCTAssertEqual(commands.configuration(from: plugin, owner: "A", active: "A"),
                       .reject(message: "Page replaced", code: "REPLACED"))
        XCTAssertEqual(commands.last, "play")
    }

    func testOneForTheLoadedEpisodeIsDone() {
        XCTAssertEqual(commands.take("1", from: plugin, for: "a", loaded: "a"), .act)
        XCTAssertEqual(commands.last, "1")
    }

    func testOneForAnotherEpisodeIsTakenUpButNotDone() {
        _ = commands.take("1", from: plugin, for: "a", loaded: "a")
        XCTAssertEqual(commands.take("2", from: plugin, for: "a", loaded: "b"), .passOver)
        XCTAssertEqual(commands.last, "2")
    }

    func testOneForAnEpisodeIsNotDoneWithNothingLoaded() {
        XCTAssertEqual(commands.take("1", from: plugin, for: "a", loaded: nil), .passOver)
        XCTAssertEqual(commands.last, "1")
    }

    func testOneForNoEpisodeIsDoneWhateverIsLoaded() {
        XCTAssertEqual(commands.take("1", from: plugin, for: nil, loaded: "a"), .act)
        XCTAssertEqual(commands.take("2", from: plugin, for: nil, loaded: nil), .act)
    }

    func testANewWindowTakesOverAndStillHasTheLastCommand() {
        _ = commands.take("1", from: plugin, for: nil, loaded: nil)
        let next = Plugin()
        commands.connect(next)
        XCTAssertTrue(commands.plugin === next)
        XCTAssertEqual(commands.last, "1")
        XCTAssertEqual(commands.take("2", from: next, for: "a", loaded: "a"), .act)
    }

    func testOneFromAnOlderWindowIsRefusedAndNotTakenUp() {
        let next = Plugin()
        commands.connect(next)
        _ = commands.take("1", from: next, for: nil, loaded: nil)
        XCTAssertEqual(commands.take("2", from: plugin, for: nil, loaded: nil), .refuse)
        XCTAssertEqual(commands.last, "1")
    }

    func testAWindowThatHasGoneIsNotKept() {
        var next: Plugin? = Plugin()
        commands.connect(next!)
        next = nil
        XCTAssertNil(commands.plugin)
        // Nor does the one before it take its place.
        XCTAssertEqual(commands.take("1", from: plugin, for: nil, loaded: nil), .refuse)
    }
}
