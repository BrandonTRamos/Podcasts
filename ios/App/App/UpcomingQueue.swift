import Foundation

/// An episode that can be queued.
protocol QueueItem {
    var id: String { get }
    var podcastId: String { get }
}

/// Something that native code did by itself, for JavaScript to deal with (`NativeEvent` in `src/native/audio.ts`).
struct QueueEvent {
    enum Kind: Equatable {
        /// It played to its end, which was here, in seconds.
        case finished(position: Double)
        /// It was taken from the queue, to play it or to pass it over.
        case taken
    }

    let id = UUID().uuidString
    let kind: Kind
    let at: Date
    let episodeId: String
    let podcastId: String
}

/// The upcoming queue, and what follows from it when an episode ends, is
/// skipped or fails. `QueuePlayer` does it. Nothing here waits for JavaScript,
/// which gives the whole queue again whenever it changes.
///
/// JavaScript may have made a queue before it heard what was taken from the
/// last one, or before it was stopped. So each says which events it takes
/// account of, and whatever the others took is left out. One that really was
/// queued again is in a queue that knows it was taken.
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

    /// How long before the end, in seconds of listening, the next file may be loaded ahead. Earlier, it would often be
    /// for nothing, and the address that a host redirects to can stop working by the time it plays.
    private static var loadsAheadFor: Double { 120 }
    /// The player can say that it has paused just before it says that the episode has ended, or just after. A pause
    /// within this many seconds of the end, with no other known cause, was the end's.
    private static var pauseAtEnd: TimeInterval { 1 }

    private(set) var entries: [Entry] = []
    /// Each event that JavaScript hasn't said is handled, oldest first.
    private(set) var events: [QueueEvent] = []
    /// The next episode, if its file failed when it was loaded ahead.
    private var failedId: String?

    /// This is the queue now, as JavaScript has it once it has dealt with these events.
    mutating func set(_ new: [Entry], known: Set<String>) {
        let taken = Set(events.filter { $0.kind == .taken && !known.contains($0.id) }.map(\.episodeId))
        entries = new.filter { !taken.contains($0.item.id) }
        failedId = nil
    }

    /// The first that isn't the one loaded.
    func next(after loaded: String?) -> Entry? {
        entries.first { $0.item.id != loaded }
    }

    /// Takes the next one, and passes over the one loaded if it is queued before it, as that has just been played.
    mutating func take(after loaded: String?, at date: Date) -> (next: Entry?, events: [QueueEvent]) {
        var new: [QueueEvent] = []
        var next: Entry?
        while next == nil, !entries.isEmpty {
            let entry = entries.removeFirst()
            new.append(happened(.taken, to: entry.item, at: date))
            if entry.item.id != loaded { next = entry }
        }
        failedId = nil
        return (next, new)
    }

    /// This episode, the one loaded, played to its end.
    mutating func finished(_ item: Item, position: Double, at date: Date) -> QueueEvent {
        // Played again, it starts over.
        left(item.id, at: 0)
        return happened(.finished(position: position), to: item, at: date)
    }

    /// This episode was left here. If it is queued, it starts from here: JavaScript may not be there to say so.
    mutating func left(_ id: String, at position: Double) {
        for index in entries.indices where entries[index].item.id == id { entries[index].position = position }
    }

    /// The listener has played this episode, so it has left the queue. JavaScript did that, so it isn't told.
    mutating func played(_ id: String) {
        entries.removeAll { $0.item.id == id }
    }

    /// JavaScript no longer needs these events, by their IDs, or any at all if nil.
    mutating func handled(_ ids: Set<String>?) {
        if let ids { events.removeAll { ids.contains($0.id) } } else { events = [] }
    }

    // MARK: - After an end

    /// Whether the next one is to play now that this one has ended, rather than be loaded and left paused.
    ///
    /// `pausedItself` is when the player last paused with nobody here asking, if no cause is known yet. At the end
    /// it pauses by itself, which says nothing against the next. Any other pause does: the listener's, an
    /// interruption's, or one for a lost output.
    static func playsNext(isWanted: Bool, pausedItself: Date?, endedAt: Date) -> Bool {
        isWanted || pausedItself.map { abs(endedAt.timeIntervalSince($0)) <= pauseAtEnd } ?? false
    }

    // MARK: - Loading the next one ahead

    /// The episode whose file is to be loaded now, so that it can start as soon as the one loaded ends. That one is
    /// here, has this length if it is known, and plays at this speed.
    func ahead(of loaded: String, position: Double, length: Double?, speed: Double) -> Entry? {
        guard let next = next(after: loaded), next.item.id != failedId else { return nil }
        guard let length else { return next }
        return length - position <= Self.loadsAheadFor * speed ? next : nil
    }

    /// The next one's file failed when it was loaded ahead. It isn't loaded ahead again and again.
    mutating func failedAhead(_ id: String) {
        failedId = id
    }

    /// Something has changed that may have made it fail, such as the network.
    mutating func mayLoadAheadAgain() {
        failedId = nil
    }

    private mutating func happened(_ kind: QueueEvent.Kind, to item: Item, at date: Date) -> QueueEvent {
        let event = QueueEvent(kind: kind, at: date, episodeId: item.id, podcastId: item.podcastId)
        events.append(event)
        return event
    }
}
