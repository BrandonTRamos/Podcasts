import XCTest

final class UpcomingQueueTests: XCTestCase {
    private struct Episode: QueueItem {
        let id: String
        var podcastId: String { "show of \(id)" }
    }

    private let now = Date(timeIntervalSince1970: 1_000)
    private var queue = UpcomingQueue<Episode>()

    private func entry(_ id: String, at position: Double = 0) -> UpcomingQueue<Episode>.Entry {
        UpcomingQueue.Entry(item: Episode(id: id), position: position)
    }

    private func set(_ ids: [String], known: Set<String> = []) {
        queue.set(ids.map { entry($0) }, known: known)
    }

    private var ids: [String] { queue.entries.map(\.item.id) }

    /// What the events say, and about which episodes.
    private func summary(_ events: [QueueEvent]) -> [String] {
        events.map { event in
            switch event.kind {
            case .finished(let position): return "\(event.episodeId) finished at \(position)"
            case .taken: return "\(event.episodeId) taken"
            }
        }
    }

    // MARK: - Moving on

    func testTakesEachInOrderFromWhereItIsToStart() {
        queue.set([entry("b", at: 1200), entry("c")], known: [])
        XCTAssertEqual(queue.next(after: "a")?.item.id, "b")

        let first = queue.take(after: "a", at: now)
        XCTAssertEqual(first.next?.item.id, "b")
        XCTAssertEqual(first.next?.position, 1200)
        XCTAssertEqual(summary(first.events), ["b taken"])
        XCTAssertEqual(first.events.first?.podcastId, "show of b")
        XCTAssertEqual(first.events.first?.at, now)

        XCTAssertEqual(queue.take(after: "b", at: now).next?.item.id, "c")
        XCTAssertNil(queue.next(after: "c"))
        let last = queue.take(after: "c", at: now)
        XCTAssertNil(last.next)
        XCTAssertEqual(summary(last.events), [])
    }

    func testPassesOverTheOneLoadedWhichLeavesTheQueueToo() {
        set(["a", "b"])
        XCTAssertEqual(queue.next(after: "a")?.item.id, "b")
        let taken = queue.take(after: "a", at: now)
        XCTAssertEqual(taken.next?.item.id, "b")
        XCTAssertEqual(summary(taken.events), ["a taken", "b taken"])
        XCTAssertEqual(ids, [])
    }

    func testHasNoNextWithOnlyTheOneLoadedQueued() {
        set(["a"])
        XCTAssertNil(queue.next(after: "a"))
        let taken = queue.take(after: "a", at: now)
        XCTAssertNil(taken.next)
        XCTAssertEqual(summary(taken.events), ["a taken"])
    }

    func testTakesTheFirstWithNothingLoaded() {
        set(["a"])
        XCTAssertEqual(queue.take(after: nil, at: now).next?.item.id, "a")
    }

    func testNeverPlaysAgainOneThatTheListenerPlayed() {
        set(["b", "c"])
        queue.played("c")
        XCTAssertEqual(ids, ["b"])
        XCTAssertEqual(queue.events.count, 0)
    }

    // MARK: - Where they start

    func testStartsOneThatWasLeftWhereItWasLeft() {
        set(["b", "a"])
        queue.left("a", at: 900)
        XCTAssertEqual(queue.entries.last?.position, 900)
    }

    func testStartsOneThatHasFinishedFromTheStart() {
        queue.set([entry("b"), entry("a", at: 100)], known: [])
        let event = queue.finished(Episode(id: "a"), position: 2712, at: now)
        XCTAssertEqual(summary([event]), ["a finished at 2712.0"])
        XCTAssertEqual(queue.entries.last?.position, 0)
    }

    // MARK: - A new queue

    func testIsReplacedByANewOne() {
        set(["b", "c"])
        set(["c", "d", "b"])
        XCTAssertEqual(ids, ["c", "d", "b"])
        set([])
        XCTAssertEqual(ids, [])
    }

    func testIsNotGivenBackWhatWasTakenByAQueueFromBeforeThat() {
        set(["b", "c"])
        _ = queue.take(after: "a", at: now)
        _ = queue.take(after: "b", at: now)
        // It also has one that was queued meanwhile.
        set(["b", "c", "d"])
        XCTAssertEqual(ids, ["d"])
    }

    func testTakesOneQueuedAgainByAQueueThatKnowsItWasTaken() {
        set(["b", "c"])
        let events = queue.take(after: "a", at: now).events
        set(["c", "b"], known: Set(events.map(\.id)))
        XCTAssertEqual(ids, ["c", "b"])
    }

    func testLeavesOutOnlyWhatTheNewQueueDoesNotKnowWasTaken() {
        set(["b", "c"])
        let first = queue.take(after: "a", at: now).events
        _ = queue.take(after: "b", at: now)
        // It knows of the first, which has been queued again, and not of the second.
        set(["c", "b"], known: Set(first.map(\.id)))
        XCTAssertEqual(ids, ["b"])
    }

    func testDoesNotLeaveOutOneThatOnlyFinished() {
        _ = queue.finished(Episode(id: "a"), position: 10, at: now)
        set(["a", "b"])
        XCTAssertEqual(ids, ["a", "b"])
    }

    func testTakesOneAgainOnceThatWasHandled() {
        set(["b"])
        _ = queue.take(after: "a", at: now)
        queue.handled(nil)
        set(["b"])
        XCTAssertEqual(ids, ["b"])
    }

    // MARK: - What happened

    func testKeepsWhatHappenedInOrderUntilItIsHandled() {
        set(["b", "c"])
        let finished = queue.finished(Episode(id: "a"), position: 60, at: now)
        _ = queue.take(after: "a", at: now)
        _ = queue.take(after: "b", at: now)
        XCTAssertEqual(summary(queue.events), ["a finished at 60.0", "b taken", "c taken"])
        XCTAssertEqual(Set(queue.events.map(\.id)).count, 3)

        queue.handled([finished.id, "unknown"])
        XCTAssertEqual(summary(queue.events), ["b taken", "c taken"])
        queue.handled(nil)
        XCTAssertEqual(summary(queue.events), [])
    }

    // MARK: - What an end is followed by

    func testPlaysTheNextAfterAnEndWhileItWasWanted() {
        XCTAssertTrue(UpcomingQueue<Episode>.playsNext(isWanted: true, pausedItself: nil, endedAt: now))
    }

    func testPlaysTheNextThoughThePlayerSaidThatItPausedAsItEnded() {
        for seconds in [-0.5, 0, 0.5] {
            XCTAssertTrue(
                UpcomingQueue<Episode>.playsNext(isWanted: false, pausedItself: now + seconds, endedAt: now)
            )
        }
    }

    func testLeavesTheNextPausedAfterAnyOtherPause() {
        // The listener, an interruption or a lost output.
        XCTAssertFalse(UpcomingQueue<Episode>.playsNext(isWanted: false, pausedItself: nil, endedAt: now))
        XCTAssertFalse(
            UpcomingQueue<Episode>.playsNext(isWanted: false, pausedItself: now - 5, endedAt: now)
        )
    }

    // MARK: - Loading the next one ahead

    private func ahead(position: Double, length: Double?, speed: Double = 1) -> String? {
        queue.ahead(of: "a", position: position, length: length, speed: speed)?.item.id
    }

    func testLoadsTheNextAheadOnlyNearTheEnd() {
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

    func testDoesNotLoadOneAheadAgainThatFailedUntilThereIsReasonTo() {
        set(["b", "c"])
        queue.failedAhead("b")
        XCTAssertNil(ahead(position: 990, length: 1000))
        // It failed, and did not finish: it is still next, and nothing takes its place.
        XCTAssertEqual(queue.next(after: "a")?.item.id, "b")
        XCTAssertEqual(queue.events.count, 0)

        queue.mayLoadAheadAgain()
        XCTAssertEqual(ahead(position: 990, length: 1000), "b")

        queue.failedAhead("b")
        set(["c", "b"])
        XCTAssertEqual(ahead(position: 990, length: 1000), "c")
    }
}
