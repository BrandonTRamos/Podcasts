import XCTest

final class EpisodeSourceTests: XCTestCase {
    private let stream = URL(string: "https://media.example.com/ep1.mp3")!
    private let copy = URL(filePath: "/Downloads/one.mp3")

    func testTheCopyIsPlayedIfThereIsOneAndTheStreamOtherwise() {
        var source = EpisodeSource(stream: stream)
        XCTAssertEqual(source.choose(copy: nil), stream)
        XCTAssertFalse(source.isCopy)
        XCTAssertEqual(source.choose(copy: copy), copy)
        XCTAssertTrue(source.isCopy)
        // It has been removed.
        XCTAssertEqual(source.choose(copy: nil), stream)
    }

    func testACopyThatArrivesTakesThePlaceOfTheStreamOnce() {
        var source = EpisodeSource(stream: stream)
        _ = source.choose(copy: nil)
        XCTAssertFalse(source.shouldChange(to: nil))
        XCTAssertTrue(source.shouldChange(to: copy))
        _ = source.choose(copy: copy)
        XCTAssertFalse(source.shouldChange(to: copy))
        // A file that has been opened still plays once it has been deleted.
        XCTAssertFalse(source.shouldChange(to: nil))
    }

    func testACopyPlaysThoughTheStreamHasNoValidAddress() {
        var source = EpisodeSource(stream: nil)
        XCTAssertEqual(source.choose(copy: copy), copy)
        XCTAssertNil(source.choose(copy: nil))
    }

    func testACopyThatCannotBePlayedIsNotTriedAgain() {
        var source = EpisodeSource(stream: stream)
        _ = source.choose(copy: copy)
        XCTAssertTrue(source.neverBecameReady())
        XCTAssertFalse(source.shouldChange(to: copy))
        XCTAssertEqual(source.choose(copy: copy), stream)
        XCTAssertFalse(source.shouldChange(to: copy))
        // Nothing else is left to try.
        XCTAssertFalse(source.neverBecameReady())
        let another = URL(filePath: "/Downloads/two.mp3")
        XCTAssertTrue(source.shouldChange(to: another))
    }

    // MARK: - Whether the network is why it failed

    private let timedOut = Failure(URLError(.timedOut))
    private let damaged = Failure(NSError(domain: "AVFoundationErrorDomain", code: -11829))

    func testTheNetworkIsWhyAStreamFailsIfTheErrorSaysSoOrThereIsNone() {
        var source = EpisodeSource(stream: stream)
        _ = source.choose(copy: nil)
        XCTAssertTrue(source.isNetworkAtFault(for: timedOut, isOnline: true))
        XCTAssertTrue(source.isNetworkAtFault(for: damaged, isOnline: false))
        XCTAssertFalse(source.isNetworkAtFault(for: damaged, isOnline: true))
    }

    func testTheNetworkIsNeverWhyACopyFails() {
        var source = EpisodeSource(stream: stream)
        _ = source.choose(copy: copy)
        XCTAssertFalse(source.isNetworkAtFault(for: damaged, isOnline: false))
        XCTAssertFalse(source.isNetworkAtFault(for: timedOut, isOnline: true))
        // So it is given up on with no network, as it is with one.
        var recovery = Recovery()
        recovery.becameReady()
        var steps: [Recovery.Step] = []
        for _ in 0..<4 {
            let isNetwork = source.isNetworkAtFault(for: damaged, isOnline: false)
            steps.append(recovery.failed(wanted: true, network: isNetwork))
        }
        XCTAssertEqual(steps, [.tryAgain(after: 1), .tryAgain(after: 4), .tryAgain(after: 10), .giveUp])
        // Its stream, once that is played in its place, needs the network.
        _ = source.choose(copy: nil)
        XCTAssertTrue(source.isNetworkAtFault(for: damaged, isOnline: false))
    }
}
