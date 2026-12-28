import Foundation

extension QueuePlayer {
    struct UndoOffer {
        let token = UUID().uuidString
        let owner: String
        let deadline: ContinuousClock.Instant
        let skip: AdSkip
        let source: PlaybackEngineSource
        let load: Int
    }

    /// The successor has already left its queue. Keep it separate from later queue edits.
    struct TailReplay {
        let interrupted: UpcomingQueue<Item>.Entry?
        let stream: PreparedStream?
    }

    struct Loaded {
        var replay: TailReplay?
        let recording: PlayedRecording
        /// Tells this load of it from any other, even of the same episode.
        let number: Int
        let since: Date
        /// The file was moved to where the episode was to start before the player had it.
        var wasMovedAhead = false
        /// The file may start: it is where the episode is.
        var isInPlace = false
        /// It has been asked to play and not to pause since, whether or not it can yet.
        var isWanted = false
        /// The engine has been told to play the file. If it stops after that, nobody here asked it to.
        var isTold = false
        var isAtEnd = false
        var hasFailed = false
        var place: Place
        var lastSequenceSeek = Date.distantPast
        var duration: Double?
        var failure: Failure?
        /// The last that its line in the log gave.
        var networkError: String?
        /// When the player last paused with nobody here asking it to, if its file may be why (`pauseBeforeFailure`).
        var pausedItself: Date?
        /// What stopped it last, for the log.
        var stoppedBy: StaticString = "listener"
        /// Chapters reported to the app. Keep the book's raw fallback markers for duration corrections.
        var chapters: [EmbeddedChapter] = [] {
            didSet {
                guard oldValue != chapters else { return }
                mediaKey = UUID().uuidString
                chaptersForJavaScript = chapters.map(\.forJavaScript)
            }
        }
        /// Names only the immutable recording metadata and the current chapter list.
        /// Loading the same episode again or changing its chapters gets a fresh key.
        private(set) var mediaKey = UUID().uuidString
        /// Cached JavaScript bridge projection of `chapters` so 500ms position ticks avoid re-mapping.
        private(set) var chaptersForJavaScript: [[String: Any]] = []
        /// The file whose chapters were last asked for. Each is read once, but again if that failed.
        var chaptersFrom: URL?
    }

    /// What was loaded before, in case it is only now heard that it had already ended.
    struct Left {
        let generation: Int
        let item: Item
        let position: Double
        let place: Place
        let duration: Double?
        let at: Date
    }
}

extension QueuePlayer.Loaded {
    /// A replacement version of the same episode can have a different duration and chapters.
    mutating func resetRecording(at position: Double) {
        place = Place(at: position)
        duration = nil
        chaptersFrom = nil
        chapters = []
    }

    func leaving(generation: Int, position: Double, at: Date) -> QueuePlayer.Left? {
        guard let item = recording.episode, !isAtEnd, replay == nil else { return nil }
        return QueuePlayer.Left(generation: generation, item: item, position: position,
                                place: place, duration: duration, at: at)
    }

    func forJavaScript(status: PlaybackStatus, position: Double, undoSkip: String?, offersPublisher: Bool,
                       queue: UpcomingQueue<QueuePlayer.Item>, next: QueuePlayer.Item?, includeMedia: Bool) -> [String: Any] {
        var state: [String: Any] = [
            "status": status.rawValue,
            "position": position
        ]
        switch recording {
        case .episode(let item):
            if includeMedia { state["episode"] = item.episode }
            state["undoSkip"] = undoSkip
            if hasFailed && offersPublisher { state["offerPublisher"] = true }
            if queue.stopsAfterCurrent { state["stopsAfterCurrent"] = true }
            if queue.playingInOrder {
                if isAtEnd { state["caughtUp"] = true }
                state["sequenceNext"] = next?.title as Any? ?? NSNull()
            }
        case .book(let book):
            if includeMedia { state["book"] = book.metadata.forPlayer }
            if let problem = book.problem { state["bookProblem"] = problem.rawValue }
            state["bookFinished"] = isAtEnd
        }
        if let duration = duration { state["duration"] = duration }
        if let failure = failure { state["error"] = failure.summary }
        if includeMedia, !chaptersForJavaScript.isEmpty { state["chapters"] = chaptersForJavaScript }
        return state
    }

    func nowPlaying(position: Double, speed: Float, status: PlaybackStatus) -> NowPlaying {
        let title: String, artist: String?, duration: Double?
        switch recording {
        case .episode(let item): (title, artist, duration) = (item.title, item.podcast, item.duration)
        case .book(let book): (title, artist, duration) = (book.metadata.title, book.metadata.author, book.metadata.duration)
        }
        return NowPlaying(
            title: title, podcast: artist, position: position,
            fileDuration: self.duration, feedDuration: duration, speed: Double(speed),
            rate: SmartSpeedController.lockScreenRate(status: status, baseSpeed: speed)
        )
    }
}
