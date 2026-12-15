import XCTest

final class UpcomingQueueTests: XCTestCase {
    private struct Episode: QueueItem {
        let id: String
    }

    private var queue = UpcomingQueue<Episode>()

    private func entry(_ id: String, at position: Double = 0) -> UpcomingQueue<Episode>.Entry {
        UpcomingQueue.Entry(item: Episode(id: id), position: position)
    }

    private func set(_ ids: [String], without taken: Set<String> = []) {
        queue.set(ids.map { entry($0) }, without: taken)
    }

    private var ids: [String] { queue.entries.map(\.item.id) }

    // MARK: - Moving on

    private func take(after loaded: String?) -> (next: UpcomingQueue<Episode>.Entry?, taken: [String]) {
        let (next, taken) = queue.take(after: loaded)
        return (next, taken.map(\.id))
    }

    func testSequenceAdvancesFromZeroWithoutTakingTheOverlappingQueueOrFallingThrough() {
        queue.set([entry("other"), entry("43", at: 900)], without: [])
        queue.follow([Episode(id: "43"), Episode(id: "44")])
        XCTAssertEqual(queue.next(after: "42")?.item.id, "43")
        XCTAssertEqual(queue.ahead(of: "42", position: 90, length: 100, speed: 1)?.position, 0)
        let first = take(after: "42")
        XCTAssertEqual(first.next?.item.id, "43")
        XCTAssertEqual(first.next?.position, 0)
        XCTAssertEqual(first.taken, [])
        XCTAssertEqual(ids, ["other", "43"])
        set(["new", "43"])
        XCTAssertEqual(take(after: "43").next?.item.id, "44")
        XCTAssertNil(queue.next(after: "44"))
        XCTAssertNil(take(after: "44").next)
        XCTAssertEqual(ids, ["new", "43"])
        queue.follow(nil)
        XCTAssertEqual(take(after: "44").taken, ["new"])
    }

    func testTakesEachInOrderFromWhereItIsToStart() {
        queue.set([entry("b", at: 1200), entry("c")], without: [])
        XCTAssertEqual(queue.next(after: "a")?.item.id, "b")

        let first = take(after: "a")
        XCTAssertEqual(first.next?.item.id, "b")
        XCTAssertEqual(first.next?.position, 1200)
        XCTAssertEqual(first.taken, ["b"])

        XCTAssertEqual(take(after: "b").next?.item.id, "c")
        XCTAssertNil(queue.next(after: "c"))
        let last = take(after: "c")
        XCTAssertNil(last.next)
        XCTAssertEqual(last.taken, [])
    }

    func testPassesOverTheOneLoadedWhichLeavesTheQueueToo() {
        set(["a", "b"])
        XCTAssertEqual(queue.next(after: "a")?.item.id, "b")
        let first = take(after: "a")
        XCTAssertEqual(first.next?.item.id, "b")
        XCTAssertEqual(first.taken, ["a", "b"])
        XCTAssertEqual(ids, [])
    }

    func testHasNoNextWithOnlyTheOneLoadedQueued() {
        set(["a"])
        XCTAssertNil(queue.next(after: "a"))
        let first = take(after: "a")
        XCTAssertNil(first.next)
        XCTAssertEqual(first.taken, ["a"])
    }

    func testTakesTheFirstWithNothingLoaded() {
        set(["a"])
        XCTAssertEqual(take(after: nil).next?.item.id, "a")
    }

    func testNeverPlaysAgainOneThatTheListenerPlayed() {
        set(["b", "c"])
        queue.played("c")
        XCTAssertEqual(ids, ["b"])
    }

    // MARK: - Where they start

    func testStartsOneThatWasLeftWhereItWasLeft() {
        set(["b", "a"])
        queue.left("a", at: 900)
        XCTAssertEqual(queue.entries.last?.position, 900)
    }

    // MARK: - A new queue

    func testIsReplacedByANewOne() {
        set(["b", "c"])
        set(["c", "d", "b"])
        XCTAssertEqual(ids, ["c", "d", "b"])
        set([])
        XCTAssertEqual(ids, [])
    }

    func testIsNotGivenBackWhatWasTakenSinceTheNewOneWasMade() {
        set(["b", "c"])
        _ = take(after: "a")
        _ = take(after: "b")
        // It also has one that was queued meanwhile.
        set(["b", "c", "d"], without: ["b", "c"])
        XCTAssertEqual(ids, ["d"])
    }

    func testTakesOneQueuedAgain() {
        set(["b", "c"])
        _ = take(after: "a")
        set(["c", "b"])
        XCTAssertEqual(ids, ["c", "b"])
    }

    // MARK: - Fetching the next one ahead

    private func ahead(position: Double, length: Double?, speed: Double = 1) -> String? {
        queue.ahead(of: "a", position: position, length: length, speed: speed)?.item.id
    }

    func testFetchesTheNextAheadOnlyNearTheEnd() {
        set(["a", "b"])
        XCTAssertNil(ahead(position: 100, length: 1000))
        XCTAssertNil(ahead(position: 879, length: 1000))
        XCTAssertEqual(ahead(position: 880, length: 1000), "b")
        // Two minutes at that speed.
        XCTAssertNil(ahead(position: 600, length: 1000, speed: 3))
        XCTAssertEqual(ahead(position: 640, length: 1000, speed: 3), "b")
        // It can't be told how near the end is.
        XCTAssertEqual(ahead(position: 100, length: nil), "b")
    }

    func testDoesNotFetchOneAheadAgainThatFailedUntilThereIsReasonTo() {
        set(["b", "c"])
        queue.failedAhead("b")
        XCTAssertNil(ahead(position: 990, length: 1000))
        // It failed, and did not finish: it is still next, and nothing takes its place.
        XCTAssertEqual(queue.next(after: "a")?.item.id, "b")

        queue.mayFetchAheadAgain()
        XCTAssertEqual(ahead(position: 990, length: 1000), "b")

        queue.failedAhead("b")
        set(["c", "b"])
        XCTAssertEqual(ahead(position: 990, length: 1000), "c")
    }
}
