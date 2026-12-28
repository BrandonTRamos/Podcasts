import Foundation

/// Stores the listener's place as it moves, and each episode as it finishes or is taken from the queue, for
/// JavaScript to take when it next runs. It is all on the phone's storage at once, if it can be, whatever then
/// becomes of the app.
///
/// `Place` says where the recording is, and `StoredChanges` has the file. `QueuePlayer` has the rest: moving the
/// recording, and when its place must be stored besides every few seconds. What this needs to know of that goes
/// through `Owner`. Nothing here waits for JavaScript.
@MainActor
final class StoredPlace {
    struct Owner {
        let recording: @MainActor () -> PlayedRecording?
        /// Episodes are played in order, so each place is a checkpoint of the sequence too.
        let isInOrder: @MainActor () -> Bool
        let isAtEnd: @MainActor () -> Bool
        let noteStatus: @MainActor () -> Void
        /// Where the recording now is, if that is to be stored and has changed since this was last asked.
        let takeChange: @MainActor () -> (seconds: Double, at: Date)?
    }

    /// The run history needs a position every ten seconds. On episodes,
    /// piggyback on every other five-second listening checkpoint. Books
    /// checkpoint on their own playback clock. A paused seek can need one save.
    enum Schedule {
        case episode, book, pending
        var seconds: Int { self == .book ? 10 : 5 }
    }

    private(set) var schedule: Schedule?
    private var historyDue = false

    /// How many finished and taken episodes have been stored since the app started, for JavaScript to tell that there
    /// is a new one.
    private(set) var finishedOrTaken = 0
    private(set) var bookChanges = 0

    private let changes: StoredChanges
    private let log: PlaybackLog
    private let owner: Owner
    private var storing: DispatchSourceTimer?

    init(changes: StoredChanges, log: PlaybackLog, owner: Owner) {
        self.changes = changes
        self.log = log
        self.owner = owner
    }

    func follow(playing: Bool, pending: Bool) {
        let next: Schedule? = playing ? (owner.recording()?.book == nil ? .episode : .book) : (pending ? .pending : nil)
        guard next != schedule else { return }
        storing?.cancel()
        storing = nil
        schedule = next
        historyDue = false
        guard let next else { return }
        let timer = DispatchSource.makeTimerSource(queue: .main)
        let interval = DispatchTimeInterval.seconds(next.seconds)
        timer.schedule(deadline: .now() + interval, repeating: next == .pending ? .never : interval)
        timer.setEventHandler { [weak self] in
            MainActor.assumeIsolated { self?.tick() }
        }
        storing = timer
        timer.resume()
    }

    func tick() {
        switch schedule {
        case .episode:
            store()
            if historyDue { owner.noteStatus() }
            historyDue.toggle()
        case .book:
            owner.noteStatus()
        case .pending:
            follow(playing: false, pending: false)
            store()
        case nil:
            break
        }
    }

    /// Stores the place as a listening change, if it has moved since it was last stored, or was loaded.
    func store() {
        guard let place = owner.takeChange() else { return }
        if let item = owner.recording()?.episode {
            changes.performBatch {
                changes.addPosition(place.seconds, episodeId: item.id, podcastId: item.podcastId, at: place.at)
                checkpoint(item, position: place.seconds, at: place.at)
            }
        } else {
            storeBook(position: place.seconds, at: place.at)
        }
    }

    func checkpoint(_ item: QueuePlayer.Item, position: Double, at: Date) {
        guard owner.isInOrder() else { return }
        changes.addSequence(position, episodeId: item.id, podcastId: item.podcastId, at: at,
                            sequenceState: owner.isAtEnd() ? "caughtUp" : nil,
                            subscription: item.episode["subscription"] as? String)
    }

    func storeBook(position: Double, at: Date, finished: Bool = false) {
        guard let book = owner.recording()?.book else { return }
        bookChanges += 1
        changes.addBook(book.metadata.id, owner: book.owner, position: position, finished: finished, at: at)
    }

    /// A new release can be the first item as well as a successor. Never keep on prefetch.
    func keepIfNeeded(_ item: QueuePlayer.Item, at now: Date) {
        guard owner.isInOrder(), item.episode["needsKeep"] as? Bool == true else { return }
        changes.addReached(episodeId: item.id, podcastId: item.podcastId, at: now)
        finishedOrTaken += 1
    }

    /// The episode was taken from the queue, to play it or to pass it over. It is on the phone's storage before it
    /// plays, if it can be.
    func wasTaken(_ item: QueuePlayer.Item, at: Date) {
        changes.addTaken(episodeId: item.id, podcastId: item.podcastId, at: at)
        finishedOrTaken += 1
        log.record("taken from the queue", at: at, about: .episode(item.id))
    }

    /// The episode played to its end, which was here. Whatever the listener then does with it, and even if the app
    /// ends, that is on the phone's storage, if it can be.
    func hasFinished(_ item: QueuePlayer.Item, position: Double, at: Date) {
        changes.addFinished(position, episodeId: item.id, podcastId: item.podcastId, at: at)
        finishedOrTaken += 1
    }
}
