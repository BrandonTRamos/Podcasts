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
        /// Where the recording now is, if that is to be stored and has changed since this was last asked.
        let takeChange: @MainActor () -> (seconds: Double, at: Date)?
    }

    /// How often to store the place, in seconds: how much can be lost if the app is ended.
    private static let storeSeconds = 5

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

    /// Stores an episode's place every few seconds from now on. A book has its own times (`BookPlayback`).
    func startStoring() {
        let timer = DispatchSource.makeTimerSource(queue: .main)
        timer.schedule(deadline: .now() + .seconds(Self.storeSeconds), repeating: .seconds(Self.storeSeconds))
        timer.setEventHandler { [weak self] in
            MainActor.assumeIsolated {
                guard let self, self.owner.recording()?.book == nil else { return }
                self.store()
            }
        }
        timer.resume()
        storing = timer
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
