import Foundation

/// An episode that can be queued.
protocol QueueItem {
    var id: String { get }
}

/// The upcoming queue, and which episode follows when one ends, is skipped or
/// fails. `QueuePlayer` does the playing. Nothing here waits for JavaScript,
/// which gives the whole queue again whenever it changes.
///
/// JavaScript may have made a queue before it heard what was taken from the
/// last one, or before it was stopped. So each says which stored changes it
/// takes account of, and whatever the others say was taken is left out
/// (`StoredChanges.taken`). One that really was queued again is in a queue
/// that knows it was taken.
///
/// Only an end makes an episode finished. One that fails, or that is skipped,
/// hasn't. One that fails before it is played is still the next: it is loaded
/// again when its turn comes, and nothing else takes its place. That is what
/// the web's player does.
struct UpcomingQueue<Item: QueueItem> {
    struct Entry {
        let item: Item
        /// Where to start it, in seconds.
        var position: Double
    }

    /// How long before the end, in seconds of listening, the next file may be fetched ahead. Earlier, it would often be
    /// for nothing, and the address that a host redirects to can stop working by the time it plays.
    private static var fetchesAheadFor: Double { 120 }

    private(set) var entries: [Entry] = []
    /// The next episode, if its file failed when it was fetched ahead.
    private var failedId: String?

    /// This is the queue now, as JavaScript has it, without those that it doesn't know were taken, by their IDs.
    mutating func set(_ new: [Entry], without taken: Set<String>) {
        entries = new.filter { !taken.contains($0.item.id) }
        failedId = nil
    }

    /// Nil follows the manual queue. An empty sequence stops, even with episodes queued.
    private var following: ArraySlice<Item>?
    private(set) var stopsAfterCurrent = false
    var playingInOrder: Bool { following != nil && !stopsAfterCurrent }

    /// Keep an empty order until an explicit load restores ordinary queue advancement.
    mutating func stopAfterCurrent() {
        follow([])
        stopsAfterCurrent = true
    }

    mutating func follow(_ episodes: [Item]?) {
        stopsAfterCurrent = false
        following = episodes.map { $0[...] }
        failedId = nil
    }

    /// The first that isn't the one loaded.
    func next(after loaded: String?) -> Entry? {
        if let following { return following.first.map { Entry(item: $0, position: 0) } }
        return entries.first { $0.item.id != loaded }
    }

    /// Takes the next one, and passes over the one loaded if it is queued before it, as that has just been played.
    /// Returns every one that was taken, too.
    mutating func take(after loaded: String?) -> (next: Entry?, taken: [Item]) {
        if following != nil {
            failedId = nil
            return (following?.popFirst().map { Entry(item: $0, position: 0) }, [])
        }
        var taken: [Item] = []
        var next: Entry?
        while next == nil, !entries.isEmpty {
            let entry = entries.removeFirst()
            taken.append(entry.item)
            if entry.item.id != loaded { next = entry }
        }
        failedId = nil
        return (next, taken)
    }

    /// This episode was left here, or at 0 if it has finished. If it is queued, it starts from here: JavaScript may
    /// not be there to say so.
    mutating func left(_ id: String, at position: Double) {
        for index in entries.indices where entries[index].item.id == id { entries[index].position = position }
    }

    /// The listener has played this episode, so it has left the queue. JavaScript did that, so it isn't told.
    mutating func played(_ id: String) {
        entries.removeAll { $0.item.id == id }
    }

    // MARK: - Fetching the next one ahead

    /// The episode whose file is to be fetched now, so that it can start as soon as the one loaded ends. That one is
    /// here, has this length if it is known, and plays at this speed.
    func ahead(of loaded: String, position: Double, length: Double?, speed: Double) -> Entry? {
        guard let next = next(after: loaded), next.item.id != failedId else { return nil }
        guard let length else { return next }
        return length - position <= Self.fetchesAheadFor * speed ? next : nil
    }

    /// The next one's file failed when it was fetched ahead. It isn't fetched again and again.
    mutating func failedAhead(_ id: String) {
        failedId = id
    }

    /// Something has changed that may have made it fail, such as the network.
    mutating func mayFetchAheadAgain() {
        failedId = nil
    }
}
