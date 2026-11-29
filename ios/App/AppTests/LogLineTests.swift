import XCTest

final class LogLineTests: XCTestCase {
    private let address = "https://media.example.com/episode.mp3?key=secret"

    func testWritesEachKindOfValueInTheOrderGiven() {
        var details: LogDetails = [
            "by": "app", "why": .whole(2), "resume": .flag(true), "t": .seconds(605.04), "speed": .number(1.25),
            "output": .name("BluetoothA2DPOutput+Speaker"), "ios": .version("27.2.1"), "run": .run("0F8FAD5B"),
            "seen": .time(Date(timeIntervalSince1970: 1_795_939_205.25))
        ]
        details.add("error", .failure(Failure(URLError(.timedOut))))
        XCTAssertEqual(
            details.text,
            " by=app why=2 resume=true t=605.0 speed=1.25 output=BluetoothA2DPOutput+Speaker ios=27.2.1"
                + " run=0F8FAD5B seen=11-29T08:00:05.250 error=NSURLErrorDomain -1001"
        )
    }

    func testJoinsDetailsInOrder() {
        let first: LogDetails = ["t": .seconds(1)]
        XCTAssertEqual((first + (["by": "app"] as LogDetails)).text, " t=1.0 by=app")
    }

    func testWritesNothingOfANameAVersionOrARunThatCouldBeAnAddress() {
        for text in [address, "media.example.com", "/episode.mp3", "a b", "name\n", "10.0.0.1:8080", "", String(repeating: "a", count: 81)] {
            XCTAssertEqual((["x": .name(text)] as LogDetails).text, " x=other")
            XCTAssertEqual((["x": .version(text)] as LogDetails).text, " x=other")
            XCTAssertEqual((["x": .run(text)] as LogDetails).text, " x=other")
        }
    }

    func testCopesWithANumberThatIsNotOne() {
        XCTAssertEqual((["t": .seconds(.nan), "x": .number(.infinity)] as LogDetails).text, " t=unknown x=unknown")
    }

    func testNamesAnEpisodeOnlyByTinCansOwnID() {
        let id = "0f8fad5b-d9cb-469f-a165-70867728950e:0123456789abcdef0123456789abcdef"
        XCTAssertEqual(EpisodeName.inLog(id), id)
        XCTAssertEqual(EpisodeName.inLog("episode-1"), "episode-1")
        XCTAssertNil(EpisodeName.inLog(nil))
        for text in [address, "media.example.com", "example:8080", "episode-1\n", ""] {
            XCTAssertEqual(EpisodeName.inLog(text), "unrecognised")
        }
    }
}

final class LoadedEpisodesTests: XCTestCase {
    private let start = Date(timeIntervalSince1970: 1_000)

    func testNamesTheEpisodeThatWasLoadedThen() {
        var episodes = LoadedEpisodes()
        XCTAssertNil(episodes.episode(at: start))
        episodes.changed(to: "one", at: start)
        episodes.changed(to: "two", at: start + 5)
        episodes.changed(to: nil, at: start + 6)
        // Told of late, as from another thread.
        XCTAssertEqual(episodes.episode(at: start + 4.999), "one")
        XCTAssertEqual(episodes.episode(at: start + 5), "two")
        XCTAssertNil(episodes.episode(at: start + 100))
        XCTAssertNil(episodes.episode(at: start - 1))
    }

    func testNamesTheLatestOnceTheClockHasBeenPutBack() {
        var episodes = LoadedEpisodes()
        episodes.changed(to: "one", at: start)
        episodes.changed(to: "two", at: start + 100)
        XCTAssertEqual(episodes.episode(at: start - 3600), "two")
    }

    func testStillNamesTheLatestAfterMany() {
        var episodes = LoadedEpisodes()
        for number in 0..<100 { episodes.changed(to: "\(number)", at: start + Double(number)) }
        XCTAssertEqual(episodes.episode(at: start + 98.5), "98")
        XCTAssertEqual(episodes.episode(at: start + 200), "99")
    }
}
