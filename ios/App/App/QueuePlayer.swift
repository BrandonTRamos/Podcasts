import AVFoundation
import Foundation
import Network
#if os(iOS)
import UIKit
#endif

/// Plays one episode or book at a time through a
/// `DualEngineCoordinator` (Apple's `AVQueuePlayer` by default, or the custom
/// sample-buffer PCM engine when Smart Speed is on and supported), and writes
/// what happens in the playback log. It never waits for JavaScript: what must
/// happen while the phone is locked happens here. So it stores the listener's
/// place too, and each episode as it finishes or is taken from the queue, for
/// JavaScript to take when it next runs.
///
/// It holds the upcoming queue, as JavaScript last gave it. When an episode
/// ends, this moves on to the next one itself. Single-item audio transport sits
/// behind `PlaybackEngine` (`AVQueuePlaybackEngine` for the standard path);
/// `QueuePlayer` changes its episode only once playback is stopped and the
/// place of the episode left is settled. `startIfAble` starts the next one only
/// once its media is where it is to start. On the standard engine, the next
/// file is fetched ahead to be quicker to start. With nothing queued, an
/// episode stays loaded at its end.
///
/// What can be told without Apple's audio classes is decided elsewhere, where
/// it is unit tested: which episode is next, and what follows an end
/// (`UpcomingQueue`), where the episode is (`Place`), what to do when its file
/// fails (`Recovery`, `Failure`), whether to carry on after something else has
/// stopped it (`Interruptions`), which changes are worth a line in the log
/// (`PlaybackEvents`), which playback engine runs and how live toggles or
/// fallbacks hand off (`DualEngineRoutingPolicy`, `DualEngineCoordinator`), and
/// how Voice Boost and Smart Speed shape audio (`VoiceBoostProcessor`,
/// `LookaheadSilenceTrimmer`, `RenderTimelineMap`, `SmartSpeedController`, `SmartSpeedStats`).
///
/// **Every pause that the listener or iOS makes goes through `halt`**, which
/// leaves the episode not wanted. What this does to the engine by itself
/// doesn't: as it changes its file, moves one that isn't ready, comes to an
/// end, gives up on a file that fails, hands off between engines, or stops a
/// player that started by itself.
///
/// **Only `startIfAble` starts playback, and never for an episode that isn't
/// wanted.** `start` makes one wanted. It is called by `play`, as the listener
/// asked, by `carryOn`, as iOS said to, and after an end, if `isToPlayOn` says
/// that nothing known has stopped it. The one other way is a file that fails
/// just as the player pauses for no known reason: it was wanted until then.
///
/// There is one of these, for as long as the app runs, whatever becomes of
/// its window (`AudioPlugin`).
@MainActor
final class QueuePlayer {
    enum SessionEvent {
        /// Something else has the audio. `isClear` is false if iOS didn't say whether that was an interruption.
        case interrupted(isClear: Bool)
        /// The same, as the output has gone.
        case outputDisconnected
        case resumeRecommended(Bool)
        /// The older notification says that an interruption is over.
        case olderEnded(shouldResume: Bool)
        /// `wasOnPhone` is whether it was the phone's own speaker, if iOS says. `isOldGone` is whether that has gone.
        case outputChanged(isOldGone: Bool, wasOnPhone: Bool?)
        case mediaServicesLost
        case mediaServicesReset
    }

    enum Control: Sendable {
        case play
        case pause
        case togglePlayPause
        /// `offered` is how many seconds iOS says to move by, which is only recorded.
        case skipBack(offered: Double)
        case skipForward(offered: Double)
        /// The scrubber was moved here, in seconds.
        case seek(to: Double)
        case next

        /// What its line in the playback log says.
        var details: LogDetails {
            switch self {
            case .play: return ["control": "play"]
            case .pause: return ["control": "pause"]
            case .togglePlayPause: return ["control": "toggle"]
            case .skipBack(let offered): return ["control": "skip-back", "offered": .seconds(offered)]
            case .skipForward(let offered): return ["control": "skip-forward", "offered": .seconds(offered)]
            case .seek(let seconds): return ["control": "seek", "to": .seconds(seconds)]
            case .next: return ["control": "next"]
            }
        }
    }

    struct Item: QueueItem {
        let id: String
        let podcastId: String
        /// Its stream's, which is `https`. Nil if the address given was not valid.
        let url: URL?
        let title: String
        /// As JavaScript gave it, for a page that joins later to show.
        let episode: [String: Any]

        var podcast: String? { episode["podcastTitle"] as? String }
        var artwork: URL? { (episode["artworkUrl"] as? String).flatMap { URL(string: $0) } }
        /// From the feed, in seconds.
        var duration: Double? { episode["durationSeconds"] as? Double }
    }

    private enum Recording {
        case episode(Item)
        case book(BookPlayback)

        var episode: Item? {
            if case .episode(let item) = self { return item }
            return nil
        }
        var book: BookPlayback? {
            if case .book(let book) = self { return book }
            return nil
        }
    }

    private struct Loaded {
        var recording: Recording
        /// Tells this load of it from any other, even of the same episode.
        let number: Int
        let since: Date
        /// Whether an engine currently holds loaded media for this episode (false after failure before retry).
        var hasMedia = false
        /// Monotonic generation token from `DualEngineCoordinator` for the currently active engine load.
        var loadGeneration = 0
        /// The file was moved to where the episode was to start before the player had it.
        var wasMovedAhead = false
        /// The file may start: it is where the episode is.
        var isInPlace = false
        /// Which of its files that is.
        var source: EpisodeSource
        /// That file has been ready to play.
        var hasBeenReady = false
        /// It has been asked to play and not to pause since, whether or not it can yet.
        var isWanted = false
        /// The engine has been told to play the file. If it stops after that, nobody here asked it to.
        var isTold = false
        var isAtEnd = false
        var hasFailed = false
        var place: Place
        var lastSequenceSeek = Date.distantPast
        var recovery = Recovery()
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
            didSet { chaptersForJavaScript = chapters.map(\.forJavaScript) }
        }
        /// Cached JavaScript bridge projection of `chapters` so 500ms position ticks avoid re-mapping.
        private(set) var chaptersForJavaScript: [[String: Any]] = []
        /// The file whose chapters were last asked for. Each is read once, but again if that failed.
        var chaptersFrom: URL?
    }

    /// The next episode's file, prefetched by the active engine after the loaded one.
    private struct Ahead {
        let item: Item
        /// Which of the episode's files it is.
        let source: EpisodeSource
        /// Token matching the engine's prefetched item.
        let token: Int
        /// Where the file was moved to, in seconds.
        let position: Double
    }

    /// What was loaded before, in case it is only now heard that it had already ended.
    private struct Left {
        let generation: Int
        let item: Item
        let position: Double
        let place: Place
        let duration: Double?
        let at: Date
    }

    static let speeds: ClosedRange<Float> = 0.5...3

    /// How often to keep where it is while it plays, for the log to say if this run ends without a word.
    private static let tickSeconds = 10
    /// How often to store the place, in seconds: how much can be lost if the app is ended.
    private static let storeSeconds = 5
    /// The player can say that it has paused just before it says that its file has failed. A pause this short a
    /// time before a failure, in seconds, was part of it: the episode is still wanted.
    private static let pauseBeforeFailure: TimeInterval = 1
    /// A file moved ahead of time has to say that it is this close to where it is to start, in seconds. Otherwise it
    /// is moved again before it plays.
    private static let closeEnough = 0.5

    /// Called soon after the state changes, and as the position moves on, but never in the background: JavaScript
    /// is stopped there, and would be told of it all at once when the app comes back.
    var onChange: (@MainActor () -> Void)?

    private let coordinator: DualEngineCoordinator
    private let clock: () -> ContinuousClock.Instant
    private let bookStream: (String, String) async throws -> BookStream
    private var resolving: Task<Void, Never>?
    private let log: PlaybackLog
    private let changes: StoredChanges
    private let downloads: Downloader
    private let observers = Observers()
    #if os(iOS)
    private let network = NWPathMonitor()
    private var backgroundTime = UIBackgroundTaskIdentifier.invalid
    private var isInBackground = UIApplication.shared.applicationState == .background
    #else
    private var isInBackground = true
    #endif
    private(set) lazy var session: AudioSession = AudioSession(
        record: { [weak self] what, at, details in
            guard let self else { return }
            self.record(what, at: at, details + self.session.details)
        },
        tell: { [weak self] event, at in self?.heard(event, at: at) }
    )
    private var interruptions = Interruptions()
    private(set) lazy var lockScreen = LockScreen(
        keptArtwork: { [weak self] address in self?.downloads.artwork(at: address) },
        use: { [weak self] control in self?.use(control) }
    )
    private var loaded: Loaded?
    /// How many episodes have been loaded, for each to have a number of its own.
    private var loads = 0
    private var nextAheadToken = 0
    private var queue = UpcomingQueue<Item>()
    /// How many finished and taken episodes have been stored since the app started, for JavaScript to tell that there
    /// is a new one.
    private var finishedOrTaken = 0
    private var bookChanges = 0
    private var sequenceSeeks = 0
    private var ahead: Ahead?
    private var left: Left?
    /// Between one episode and the next, when there is no sound, and nothing is wanted yet.
    private var isMovingOn = false
    private var events = PlaybackEvents()
    private var speed: Float = 1
    private var podcastSpeed: Float = 1
    private var podcastEffects = PlaybackEngineEffects()
    /// How many seconds the lock screen's skip buttons move by. JavaScript gives the listener's own as it starts.
    private var skips = (back: 15.0, forward: 30.0)
    private var isOnline = true
    private var lastTransportStatus = PlaybackEngineTransportStatus.paused
    private var ticks: DispatchSourceTimer?
    private var storing: DispatchSourceTimer?
    /// Loads a failed file afresh when its wait runs out.
    private var retry: DispatchWorkItem?
    /// Loads a file afresh that has stopped for too long.
    private var stuck: DispatchWorkItem?
    private var willTellOfChange = false

    #if os(iOS)
    convenience init(log: PlaybackLog, changes: StoredChanges, downloads: Downloader) {
        let coordinator = DualEngineCoordinator(
            standardEngine: AVQueuePlaybackEngine(),
            makeCustomEngine: { SampleBufferPlaybackEngine() },
            customEngineAvailability: { source in
                // Downloaded local copies and remote streams (including Preview episodes) use the
                // sample-buffer PCM engine when Smart Speed is on; HLS playlists fall back silently to `AVQueuePlayer`.
                if !source.isCopy && PlaybackEngineSupport.isHLSURL(source.url) {
                    return .unsupported(.hlsStream)
                }
                return .supported
            }
        )
        self.init(log: log, changes: changes, downloads: downloads, coordinator: coordinator,
                  bookStream: { try await BooksPlugin.books.stream(id: $0, owner: $1) })
    }
    #endif

    init(log: PlaybackLog, changes: StoredChanges, downloads: Downloader, coordinator: DualEngineCoordinator,
         clock: @escaping () -> ContinuousClock.Instant = { .now },
         bookStream: @escaping (String, String) async throws -> BookStream) {
        self.coordinator = coordinator
        self.clock = clock
        self.bookStream = bookStream
        self.log = log
        self.changes = changes
        self.downloads = downloads
        downloads.onRemoval = { [weak self] id in
            guard let self, let ahead = self.ahead, ahead.item.id == id, ahead.source.isCopy else { return }
            self.removeFileAhead()
        }
        setUpSession()
        observeCoordinator()
        observeApp()
        observeNetwork()
        startTicks()
        startStoring()
        lockScreen.setSkips(back: skips.back, forward: skips.forward)
        showOnLockScreen()
    }

    // MARK: - Controls. `requester` is who asked: the app, or a remote control such as the lock screen.

    /// A lookup can outlast both an episode and a decision to stop advancing.
    private var selection = 0
    /// The loaded episode's, which a command for one episode has to be for (`AudioCommands`).
    var loadedId: String? { loaded?.recording.episode?.id }
    private var activeBook: BookPlayback? { loaded?.recording.book }
    var bookId: String? { activeBook?.metadata.id }

    func loadBook(_ book: CatalogBook, owner: String, speed: Float) {
        if activeBook?.matches(id: book.id, owner: owner) == true { return }
        interruptions.forget()
        replaceLoaded(with: .book(BookPlayback(book, owner: owner)), at: 0)
        queue.follow(nil)
        changes.selectSequence(nil)
        removeFile()
        coordinator.setAudioEffects(PlaybackEngineEffects())
        setSpeed(speed)
        guard restoreBookPlace() else { return }
        loadNewFile()
        changed()
    }

    /// An unreadable journal is not an empty one. Retry must read it again before starting audio.
    private func restoreBookPlace() -> Bool {
        guard let book = activeBook else { return true }
        do {
            if let saved = try changes.bookPlace(book.metadata.id, owner: book.owner) {
                loaded?.place = Place(at: saved.position)
                loaded?.isAtEnd = saved.finished
            }
            return true
        } catch {
            fileFailed(error, at: Date())
            return false
        }
    }

    /// Loads the episode in place of whatever is loaded, at this position.
    ///
    /// An ordinary load of the current episode keeps its live position. Play from here
    /// explicitly restarts it, even if the listener chose the same episode again.
    func load(_ item: Item, at position: Double, play: Bool, following: [Item]? = nil, caughtUp: Bool = false,
              expectedSelection: Int? = nil) {
        // Checked here, on the same actor as remote Next, even if the page was suspended.
        if let expectedSelection, selection != expectedSelection { return }
        if following == nil, item.id == loadedId {
            selection += 1
            if queue.playingInOrder { storePlace() }
            queue.follow(nil)
            if play {
                changes.selectSequence(nil)
                queue.played(item.id)
                self.play(by: "app")
            }
            return
        }
        interruptions.forget()
        let leavingBook = activeBook != nil
        replaceLoaded(with: .episode(item), at: position)
        if leavingBook { restorePodcastSettings() }
        // Only now, or the one being replaced would have the file of another fetched ahead as its place is stored.
        queue.follow(following)
        if following != nil {
            loaded?.isAtEnd = caughtUp && !play && following?.isEmpty == true
            left = nil
            if play {
                let now = Date()
                keepIfNeeded(item, at: now)
                checkpoint(item, position: self.position, at: now)
            }
        } else if play {
            queue.played(item.id)
        }
        if play { changes.selectSequence(following == nil ? nil : item.podcastId) }
        loadNewFile()
        if play && status != .failed { self.play(by: "app") }
        changed()
    }

    /// Puts this episode in place of the one loaded, paused, and with no file yet. The place of the one loaded is
    /// stored first, while the engine still has its file.
    private func replaceLoaded(with recording: Recording, at position: Double) {
        storePlace()
        coordinator.pause()
        // Any wait is for that one's file.
        cancelRetry()
        stuck?.cancel()
        stuck = nil
        let place = self.position
        if let loaded {
            if let item = loaded.recording.episode, !loaded.isAtEnd, !loaded.hasFailed { queue.left(item.id, at: place) }
            // Where the one that this takes the place of had got to.
            record("replaced")
        }
        events.stopped()
        recordEngineSummary()
        let now = Date()
        left = nil
        // Once the listener has skipped or switched away from a sequence, its old
        // file must never turn a position checkpoint into a completion.
        if !queue.playingInOrder, let loaded, let item = loaded.recording.episode,
           recording.book == nil, loaded.hasMedia, !loaded.isAtEnd {
            left = Left(
                generation: loaded.loadGeneration,
                item: item,
                position: place,
                place: loaded.place,
                duration: loaded.duration,
                at: now
            )
        }
        log.loaded(recording.episode?.id, at: now)
        selection += 1
        loads += 1
        coordinator.prepareForReplacement()
        lastTransportStatus = .paused
        loaded = Loaded(
            recording: recording, number: loads, since: now, source: EpisodeSource(stream: recording.episode?.url),
            place: Place(at: position.isFinite ? max(position, 0) : 0)
        )
    }

    private func loadNewFile() {
        record("loading", ["from": storedCopy == nil ? "stream" : "stored"])
        loadFile(resetFallback: true)
    }

    func play(by requester: StaticString) {
        record("asked to play", ["by": .word(requester)])
        guard loaded != nil else { return }
        // Before anything that takes time: played from the lock screen, the app may have been suspended until now.
        askForBackgroundTime()
        // Whatever iOS has or hasn't said of an interruption: the listener can always try.
        let isActive = activate()
        let isOnPhone = session.isOnPhone
        guard isActive else {
            interruptions.listenerRefused(isOnPhone: isOnPhone, at: Date())
            halt(by: "refused")
            return
        }
        interruptions.listenerPlayed(isOnPhone: isOnPhone)
        start()
    }

    private func activate() -> Bool {
        do {
            try session.activate()
            record("session activated")
            return true
        } catch {
            loaded?.failure = Failure(error)
            record("session not activated", ["error": .failure(Failure(error))])
            return false
        }
    }

    /// Plays it on from where it is, once it can. The session is active, and nothing is against it.
    private func start() {
        loaded?.pausedItself = nil
        loaded?.isWanted = true
        if loaded?.hasFailed == true {
            // Asked for again, so it is dealt with from the start.
            loaded?.hasFailed = false
            loaded?.failure = nil
            activeBook?.problem = nil
            loaded?.recovery = Recovery()
            guard restoreBookPlace() else { return }
        }
        let replayBook = activeBook != nil && loaded?.isAtEnd == true
        if !replayBook && loaded?.isAtEnd == true { move(to: 0) }
        if resolving == nil && (loaded?.hasMedia != true || coordinator.hasFailedLoad) { loadFile(resetFallback: false) }
        if replayBook {
            // Treat Replay like a deliberate seek. The finished place stands until the engine confirms it.
            seek(to: 0)
            return
        }
        // A stream that is playing is left to play on.
        if loaded?.isTold == false {
            changeToCopy()
            putInPlace()
        }
        startIfAble()
        lockScreen.fetchMissingArtwork()
        changed()
    }

    func pause(by requester: StaticString) {
        record("asked to pause", ["by": .word(requester)])
        // Even if it is paused already: it isn't to carry on after an interruption.
        interruptions.listenerPaused()
        guard loaded?.hasFailed == false else { return }
        halt(by: "listener")
    }

    /// Pauses it, if it isn't already, whoever or whatever has stopped it, and calls off anything that would have
    /// started it again.
    private func halt(by what: StaticString, at: Date = Date()) {
        cancelRetry()
        // Known to have been stopped, so a failure just after it is not one while it played.
        loaded?.pausedItself = nil
        // By the rate too, in case the player has started by itself.
        if loaded?.isWanted == true || coordinator.isRateNonZero {
            // Even a short listen can stop before the first periodic position arrives.
            if activeBook != nil { played() }
            loaded?.stoppedBy = what
            loaded?.isWanted = false
            stopFile()
        } else {
            coordinator.pause()
        }
        storePlace()
        changed(at: at)
    }

    /// A control was used on the lock screen or in Control Center, or a button on headphones or another accessory.
    /// Which of those can't be told.
    private func use(_ control: Control) {
        record("remote control", control.details)
        switch control {
        case .play:
            play(by: "remote")
        case .pause:
            pause(by: "remote")
        case .togglePlayPause:
            // By what was asked for, and not by what is heard: while it loads, this pauses it.
            if loaded?.isWanted == true { pause(by: "remote") } else { play(by: "remote") }
        case .next:
            next(by: "remote")
        // By the listener's own intervals, whatever iOS offers, as on the web.
        case .skipBack:
            skip(by: -skips.back)
        case .skipForward:
            // At its end, there is nowhere further.
            if loaded?.isAtEnd == false { skip(by: skips.forward) }
        case .seek(let seconds):
            seek(to: Place.within(seconds, length: loaded?.duration))
        }
        // Now, as a paused app can be suspended again at once.
        storePlace()
    }

    /// From where a move still being made is to end, so that quick presses add up. Only the file's own length
    /// bounds it, as the feed's can be wrong.
    private func skip(by seconds: Double) {
        seek(to: Place.within(position + seconds, length: loaded?.duration))
    }

    func setSpeed(_ wanted: Float) {
        guard wanted.isFinite else { return }
        speed = min(max(wanted, Self.speeds.lowerBound), Self.speeds.upperBound)
        if activeBook == nil { podcastSpeed = speed }
        coordinator.setBaseSpeed(speed)
        changed()
    }

    private func restorePodcastSettings() {
        speed = podcastSpeed
        coordinator.setBaseSpeed(speed)
        coordinator.setAudioEffects(podcastEffects)
    }

    func setSkips(back: Double, forward: Double) {
        guard back.isFinite, back > 0, forward.isFinite, forward > 0 else { return }
        skips = (back, forward)
        lockScreen.setSkips(back: back, forward: forward)
        record("skips", ["back": .seconds(back), "forward": .seconds(forward)])
    }

    func setAudioEffects(voiceBoost: Bool, smartSpeed: Bool) {
        let previous = coordinator.effects
        let next = PlaybackEngineEffects(voiceBoost: voiceBoost, smartSpeed: smartSpeed)
        podcastEffects = next
        guard activeBook == nil else { return }
        if previous != next {
            record("audio effects", ["voiceBoost": .flag(voiceBoost), "smartSpeed": .flag(smartSpeed)])
        }
        let exactPosition = position
        let wasWanted = loaded?.isWanted == true
        _ = coordinator.setAudioEffects(next, at: exactPosition, isWanted: wasWanted)
    }

    func seek(to seconds: Double) {
        guard loaded != nil, seconds.isFinite else { return }
        let place: Double
        if let book = activeBook {
            place = Place.within(seconds, length: loaded?.duration)
            if !book.seeking { storePlace() }
            book.seeking = true
        } else {
            if queue.playingInOrder { storePlace() }
            place = max(seconds, 0)
        }
        // Chosen in this file, it can be its end. Chosen before the file is ready, it can be past it.
        let isInFile = coordinator.isReady && (coordinator.duration.map { place <= $0 } ?? false)
        events.moved()
        move(to: place, fit: isInFile ? .known : .unknown)
        changed()
    }

    /// Called on the main queue immediately after the journal accepted this place.
    /// Never interrupt listening or replace an outstanding deliberate seek.
    func adoptBook(_ state: StoredChanges.BookState, owner: String) {
        guard let book = activeBook, book.matches(id: state.bookId, owner: owner),
              loaded?.isWanted == false, !book.seeking,
              position != state.position || loaded?.isAtEnd != state.finished else { return }
        loaded?.isAtEnd = state.finished
        adopt(state.position)
    }

    /// Moves to a place saved on another device, unless it is playing. That is no change made here.
    func adopt(_ seconds: Double) {
        guard loaded?.isWanted == false, seconds.isFinite else { return }
        record("moved to a place saved elsewhere", ["to": .seconds(seconds)])
        events.moved()
        move(to: max(seconds, 0))
        loaded?.place.takeChange()
        changed()
    }

    /// Removing a download explicitly unloads its episode. A page disconnect
    /// merely stops the engine and preserves the last selection for relaunch.
    func stop(deselect: Bool = false) {
        record("stopped")
        storePlace()
        if deselect, queue.playingInOrder { changes.selectSequence(nil) }
        events.stopped()
        interruptions.forget()
        cancelRetry()
        removeFile()
        recordEngineSummary()
        let leavingBook = activeBook != nil
        selection += 1
        loaded = nil
        queue.follow(nil)
        if leavingBook { restorePodcastSettings() }
        // Nothing more is to be stored for it: what is stored may be about to be forgotten.
        left = nil
        log.loaded(nil, at: Date())
        changed()
    }

    /// The state as JavaScript is given it (`NativeAudioState` in `src/native/audio.ts`), but for its command.
    /// Positions are not rounded: JavaScript compares them with those it gave.
    var state: [String: Any] {
        var all: [String: Any] = ["finishedOrTaken": finishedOrTaken, "queued": queue.entries.count]
        all["bookChanges"] = bookChanges
        all["sequenceSeeks"] = sequenceSeeks
        all["selection"] = selection
        guard let loaded else { return all }
        var state: [String: Any] = [
            "status": status.rawValue,
            "position": position
        ]
        switch loaded.recording {
        case .episode(let item):
            state["episode"] = item.episode
            if queue.stopsAfterCurrent { state["stopsAfterCurrent"] = true }
            if queue.playingInOrder {
                if loaded.isAtEnd { state["caughtUp"] = true }
                state["sequenceNext"] = queue.next(after: item.id)?.item.title as Any? ?? NSNull()
            }
        case .book(let book):
            state["book"] = book.metadata.forPlayer
            if let problem = book.problem { state["bookProblem"] = problem.rawValue }
            state["bookFinished"] = loaded.isAtEnd
        }
        if let duration = loaded.duration { state["duration"] = duration }
        if let failure = loaded.failure { state["error"] = failure.summary }
        if !loaded.chaptersForJavaScript.isEmpty { state["chapters"] = loaded.chaptersForJavaScript }
        all["loaded"] = state
        return all
    }

    private var status: PlaybackStatus {
        guard let loaded else { return .paused }
        if loaded.hasFailed { return .failed }
        guard loaded.isWanted else { return .paused }
        return loaded.isTold && coordinator.transportStatus == .playing ? .playing : .waiting
    }

    private var position: Double {
        let seconds = playerSeconds
        return loaded?.place.position(player: seconds) ?? 0
    }

    /// Where the active engine says that the loaded episode's file is. Not a number if it has another file, or none,
    /// so that another episode's position is never taken for this one's: `Place` then keeps to what it last had.
    private var playerSeconds: Double {
        guard loaded?.hasMedia == true else { return .nan }
        return coordinator.currentTime
    }

    // MARK: - The queue

    /// The queue, as JavaScript has it once it has dealt with these stored changes, by their IDs.
    func setQueue(_ entries: [UpcomingQueue<Item>.Entry], known: Set<String>) {
        let before = queue.entries.count
        // From what is stored, so that a queue given after a launch can't bring back what an earlier run took.
        queue.set(entries, without: changes.taken(except: known))
        let after = queue.entries.count
        // Not each time that only an order or a place changes.
        if after != before || after != entries.count {
            record("queue changed", ["episodes": .whole(after), "left-out": .whole(entries.count - after)])
        }
        // Its copy has been removed, and may take up its space for as long as it is open.
        if let ahead, ahead.source.isCopy, storedCopy(of: ahead.item) == nil { removeFileAhead() }
        changed()
    }

    /// A clear belongs to a podcast, even if native playback has advanced since the menu opened.
    func clearSequence(_ podcastId: String) {
        let active = queue.playingInOrder && loaded?.recording.episode?.podcastId == podcastId
        if active { storePlace() }
        changes.clearSequence(podcastId)
        detachSequence(podcastId)
    }

    /// A different device replaced or cleared this sequence. Leave the loaded
    /// audio alone, but never checkpoint it over the winner or take a successor.
    func detachSequence(_ podcastId: String) {
        guard queue.playingInOrder, loaded?.recording.episode?.podcastId == podcastId else { return }
        changes.selectSequence(nil)
        selection += 1
        queue.stopAfterCurrent()
        removeFileAhead()
        // A listener's Retry may still be loading. Only audio already playing should carry on.
        if status == .waiting { pause(by: "listener") } else { changed() }
    }

    /// Plays the next queued episode in place of the one loaded, if there is one, keeping the place in that one.
    func next(by requester: StaticString) {
        record("asked for the next", ["by": .word(requester)])
        // Before anything that takes time, as in `play`.
        askForBackgroundTime()
        let hasMovedOn = moveOn(after: "skip")
        // The listener has asked for it, whatever stopped the one before.
        if hasMovedOn && status != .failed { play(by: requester) } else { changed() }
    }

    /// Takes the next episode from the queue, and loads it in place of the one loaded, paused where it is to start.
    /// False if there is none.
    private func moveOn(after what: StaticString) -> Bool {
        guard let id = loadedId else { return false }
        isMovingOn = true
        defer { isMovingOn = false }
        // Its place goes first, and then what was taken, in the order that they happened.
        storePlace()
        let (next, taken) = queue.take(after: id)
        let now = Date()
        for item in taken { wasTaken(item, at: now) }
        guard let next else { return false }
        keepIfNeeded(next.item, at: now)
        let ahead = ahead
        replaceLoaded(with: .episode(next.item), at: next.position)
        checkpoint(next.item, position: next.position, at: now)
        let isFetched = takeFile(from: ahead)
        record("moved on", ["after": .word(what), "fetched-ahead": .flag(isFetched)])
        if !isFetched { loadNewFile() }
        return true
    }

    /// A new release can be the first item as well as a successor. Never keep on prefetch.
    private func keepIfNeeded(_ item: Item, at now: Date) {
        guard queue.playingInOrder, item.episode["needsKeep"] as? Bool == true else { return }
        changes.addReached(episodeId: item.id, podcastId: item.podcastId, at: now)
        finishedOrTaken += 1
    }

    /// The episode was taken from the queue, to play it or to pass it over. It is on the phone's storage before it
    /// plays, if it can be.
    private func wasTaken(_ item: Item, at: Date) {
        changes.addTaken(episodeId: item.id, podcastId: item.podcastId, at: at)
        finishedOrTaken += 1
        log.record("taken from the queue", at: at, about: .episode(item.id))
    }

    /// The episode played to its end, which was here. Whatever the listener then does with it, and even if the app
    /// ends, that is on the phone's storage, if it can be.
    private func hasFinished(_ item: Item, position: Double, at: Date) {
        changes.addFinished(position, episodeId: item.id, podcastId: item.podcastId, at: at)
        finishedOrTaken += 1
        // Played again, it starts over.
        queue.left(item.id, at: 0)
    }

    /// Has the active engine fetch the next episode's file as the loaded one nears its end. It doesn't change what plays.
    private func fetchAhead() {
        // While it moves on, the next one has left the queue, but has yet to be loaded. Its file is still wanted.
        guard coordinator.supportsPrefetch, !isMovingOn, let id = loadedId else { return }
        guard let loaded, loaded.hasMedia, loaded.isTold, loaded.hasBeenReady, coordinator.hasLoadedMedia else {
            return
        }
        let next = queue.next(after: id)
        // Something else is next now. If only its place or its copy has changed, that is seen to when its turn comes.
        if let ahead, !isSame(ahead.item, as: next?.item) { removeFileAhead() }
        guard ahead == nil, let entry = queue.ahead(
            of: id, position: position, length: loaded.duration, speed: Double(speed)
        ) else { return }
        fetch(entry, from: EpisodeSource(stream: entry.item.url))
    }

    private func fetch(_ entry: UpcomingQueue<Item>.Entry, from source: EpisodeSource) {
        var source = source
        guard let url = source.choose(copy: storedCopy(of: entry.item)) else {
            // It fails when its turn comes, as any other does.
            queue.failedAhead(entry.item.id)
            return
        }
        guard !queue.playingInOrder || isOnline || source.isCopy else { return }
        let start = entry.position.isFinite ? max(entry.position, 0) : 0
        nextAheadToken += 1
        let token = nextAheadToken
        let engineSource = PlaybackEngineSource(url: url, isCopy: source.isCopy)
        guard coordinator.prefetchNext(source: engineSource, at: start, token: token) else { return }
        ahead = Ahead(item: entry.item, source: source, token: token, position: start)
        log.record("fetching ahead", about: .episode(entry.item.id), [
            "from": source.isCopy ? "stored" : "stream", "at": .seconds(start)
        ])
    }

    private func isSame(_ item: Item, as other: Item?) -> Bool {
        item.id == other?.id && item.url == other?.url
    }

    private func removeFileAhead() {
        guard ahead != nil else { return }
        ahead = nil
        coordinator.clearPrefetchedNext()
    }

    /// Makes the file fetched ahead the loaded episode's, if it is the one to play and hasn't failed. If not, it is to
    /// be loaded afresh. The player is paused, and stays so as it moves on: only `startIfAble` starts it.
    private func takeFile(from fetched: Ahead?) -> Bool {
        // A stored copy can have come, or gone, since it was fetched.
        let copy = storedCopy
        guard let fetched, ahead?.token == fetched.token, isSame(fetched.item, as: loaded?.recording.episode),
              !queue.playingInOrder || isOnline || fetched.source.isCopy,
              let url = fetched.source.current, !fetched.source.shouldChange(to: copy),
              copy != nil || !fetched.source.isCopy else { return false }
        let engineSource = PlaybackEngineSource(url: url, isCopy: fetched.source.isCopy)
        let currentPosition = position
        guard let promoted = coordinator.promotePrefetchedNext(
            token: fetched.token,
            source: engineSource,
            at: currentPosition
        ) else {
            return false
        }
        ahead = nil
        let isAtStart = currentPosition == 0 && fetched.position == 0
        loaded?.source = fetched.source
        loaded?.hasMedia = true
        loaded?.loadGeneration = promoted.generation
        loaded?.wasMovedAhead = true
        loaded?.isInPlace = isAtStart
        lastTransportStatus = .paused
        // It may have been ready for some time.
        if promoted.promoted.isReady, let info = promoted.promoted.readyInfo {
            engineReady(generation: promoted.generation, info: info, at: Date())
        }
        return true
    }

    /// The next episode's file failed before its turn. It hasn't been played, so it is neither finished nor passed
    /// over: its file is loaded afresh once it is its turn. It is fetched ahead again if its stream is still to be
    /// tried, or once the network is back.
    private func fileAheadFailed(token: Int, error: Error?, at: Date) {
        guard let failed = ahead, failed.token == token else { return }
        log.record("failed ahead", at: at, about: .episode(failed.item.id), [
            "error": .failure(Failure(error)), "online": .flag(isOnline)
        ])
        removeFileAhead()
        var source = failed.source
        if source.neverBecameReady(), loaded?.hasMedia == true, coordinator.hasLoadedMedia,
           let next = queue.next(after: loadedId), isSame(failed.item, as: next.item) {
            fetch(next, from: source)
        } else {
            queue.failedAhead(failed.item.id)
        }
    }

    // MARK: - The file

    /// Only the active native store can supply a file, including the next
    /// episode while the page is asleep. A stale page may still know its URL.
    private var storedCopy: URL? { loaded?.recording.episode.flatMap { storedCopy(of: $0) } }

    private func storedCopy(of item: Item) -> URL? {
        downloads.copy(of: item.id).map { URL(filePath: $0.path) }
    }

    /// Loads the stored copy in place of the stream, if there is now one to play. Returns whether it has.
    @discardableResult
    private func changeToCopy() -> Bool {
        let copy = storedCopy
        guard loaded?.hasMedia == true, loaded?.source.shouldChange(to: copy) == true else { return false }
        record("changing to the stored copy")
        loadFile(resetFallback: true)
        return true
    }

    /// Loads the episode's file afresh, to start from where the episode is: its stored copy if it has one, and its
    /// stream otherwise.
    private func loadFile(resetFallback: Bool) {
        cancelRetry()
        removeFile(loading: true)
        guard loaded != nil else { return }
        loaded?.hasBeenReady = false
        if let book = activeBook {
            let id = book.metadata.id, owner = book.owner
            resolving = Task { [weak self, bookStream] in
                do {
                    let stream = try await bookStream(id, owner)
                    guard !Task.isCancelled, let self else { return }
                    self.resolving = nil
                    self.install(PlaybackEngineSource(book: stream), resetFallback: resetFallback)
                    self.startIfAble()
                    self.changed()
                } catch {
                    guard !Task.isCancelled else { return }
                    self?.resolving = nil
                    self?.fileFailed(error, at: Date())
                }
            }
            return
        }
        let copy = storedCopy
        guard let url = loaded?.source.choose(copy: copy) else {
            fileFailed(URLError(.badURL), at: Date())
            return
        }
        let isCopy = loaded?.source.isCopy == true
        if queue.playingInOrder && !isOnline && !isCopy {
            fileFailed(URLError(.notConnectedToInternet), at: Date())
            return
        }
        install(PlaybackEngineSource(url: url, isCopy: isCopy), resetFallback: resetFallback)
    }

    private func install(_ source: PlaybackEngineSource, resetFallback: Bool) {
        let start = position
        let result = coordinator.load(
            source: source,
            at: start,
            resetFallback: resetFallback
        )
        // At the start, there is nowhere to move to first.
        loaded?.hasMedia = true
        loaded?.loadGeneration = result.generation
        let inPlace = start == 0 && activeBook?.seeking != true && loaded?.place.isMoving != true
        loaded?.isInPlace = inPlace
        lastTransportStatus = .paused
    }

    /// Stops the active engine and releases its media, keeping the place. Told of nothing more, it can't fail later.
    private func removeFile(loading: Bool = false) {
        resolving?.cancel()
        resolving = nil
        ahead = nil
        // A seek made with no file (including Replay) is still pending on Retry.
        // Keep its origin until the engine confirms it or this load fails.
        let pending = loading && queue.playingInOrder && loaded?.hasMedia == false && loaded?.place.isMoving == true
        if queue.playingInOrder && !pending { loaded?.place.cancelMove() }
        if let book = activeBook {
            loaded?.place.cancelMove()
            loaded?.chaptersFrom = nil
            book.seeking = false
            book.embedded = []
        }
        if !pending { loaded?.place.lostFile() }
        loaded?.isTold = false
        loaded?.wasMovedAhead = false
        loaded?.isInPlace = false
        loaded?.hasMedia = false
        coordinator.unload()
        lastTransportStatus = .paused
    }

    /// Stops the active engine where it is, keeping the file.
    private func stopFile() {
        // First, so that the player pausing is known to have been asked for.
        loaded?.isTold = false
        coordinator.pause()
        let seconds = playerSeconds
        loaded?.place.stay(at: seconds)
    }

    /// Starts the active engine if it is wanted, can start from the right place, and hasn't lost its output.
    private func startIfAble() {
        guard let loaded, loaded.isWanted, loaded.hasMedia, loaded.isInPlace, !loaded.place.isMoving,
              !loaded.isTold else { return }
        // This can be some time after it was asked for, as when its file has failed and been loaded again.
        guard interruptions.mayStart(isOnPhone: session.isOnPhone) else {
            outputLost(at: Date())
            return
        }
        self.loaded?.isTold = true
        activeBook?.started(at: clock())
        coordinator.play(atRate: speed)
    }

    /// Moves the episode here. A file not ready for that is moved once it is: asking it to move before then, and to
    /// say when it has, may end the app (docs/iphone/native-audio.md).
    private func move(to seconds: Double, fit: Place.Fit = .unknown) {
        if activeBook == nil { loaded?.isAtEnd = false }
        guard let move = loaded?.place.move(to: seconds, fit: fit) else { return }
        guard loaded?.hasMedia == true, coordinator.isReady else {
            // Whatever it was about to play is not from here.
            if loaded?.isTold == true {
                loaded?.isTold = false
                coordinator.pause()
            }
            loaded?.isInPlace = false
            return
        }
        let generation = loaded?.loadGeneration
        coordinator.seek(to: seconds) { [weak self] finished in
            self?.moved(generation: generation, move, finished: finished)
        }
    }

    /// Moves a file that is ready to where the episode is, if it isn't there yet. A place from another file can be
    /// past this one's end. It is kept as it is until it is played: it is still the listener's place in the other,
    /// and moving it would be a listening change that nobody made.
    private func putInPlace(isPositionedAtStart: Bool = false) {
        guard let loaded, loaded.hasMedia, coordinator.isReady else { return }
        // A restored end stays put until an explicit seek or replay, even if the file changed.
        if queue.playingInOrder && loaded.isAtEnd { return }
        let place = position
        if loaded.recording.book?.seeking == true {
            move(to: Place.within(place, length: loaded.duration), fit: .known)
            return
        }
        // One that this file is known to have is left alone, as its length can be a guess that is too short.
        let fitting = loaded.place.fit == .known ? place : Place.fitting(place, length: coordinator.duration ?? .nan)
        if fitting == place {
            guard !loaded.isInPlace else { return }
            let isThere = abs(coordinator.currentTime - place) <= Self.closeEnough
            if (isPositionedAtStart || loaded.wasMovedAhead), !loaded.place.isMoving, isThere {
                self.loaded?.isInPlace = true
                startIfAble()
            } else {
                move(to: place)
            }
        } else if loaded.isWanted {
            record("past the end, so moved back", [
                "to": .seconds(fitting), "from": loaded.source.isCopy ? "stored" : "stream"
            ])
            events.moved()
            move(to: fitting)
        }
    }

    private func moved(generation: Int?, _ move: Int, finished: Bool) {
        // The file has been replaced, or another move is still to be made.
        let arrived = finished || (activeBook == nil && !queue.playingInOrder)
        guard generation == loaded?.loadGeneration, loaded?.place.arrived(move, finished: arrived) == true else { return }
        if let book = activeBook, book.seeking {
            book.seeking = false
            if finished {
                let seconds = position
                let at = Date()
                loaded?.isAtEnd = false
                book.lastSeekAt = at
                loaded?.place.takeChange()
                storeBook(position: seconds, at: at)
                if let duration = loaded?.duration, seconds >= duration {
                    // A scrub to the boundary can post the same end notification as natural playback.
                    loaded?.isWanted = false
                    stopFile()
                }
            }
        }
        if !arrived && coordinator.currentTime != position {
            // A superseded seek may have moved the engine. Never play on or save from that discarded target.
            fileFailed(nil, at: Date())
            return
        }
        if finished, queue.playingInOrder {
            loaded?.lastSequenceSeek = Date()
            storePlace()
            sequenceSeeks += 1
        }
        record("moved", ["finished": .flag(finished)])
        loaded?.isInPlace = true
        startIfAble()
        changed()
    }

    private func engineReady(generation: Int, info: PlaybackEngineReadyInfo, at: Date) {
        guard generation == loaded?.loadGeneration, loaded?.hasBeenReady == false else { return }
        loaded?.recovery.becameReady()
        loaded?.hasBeenReady = true
        // Without these, Apple promises only 1x to 2x.
        record("ready", at: at, [
            "above2x": .flag(info.canPlayFastForward), "below1x": .flag(info.canPlaySlowForward)
        ])
        if let duration = info.duration {
            durationChanged(generation: generation, duration: duration)
        }
        putInPlace(isPositionedAtStart: info.isPositionedAtStart)
        if activeBook != nil { selectBookChapters() } else { readChapters() }
        changed()
    }

    /// Updates `loaded` transport tracking after a live Smart Speed toggle handoff or automatic engine fallback.
    private func engineSwitched(_ handoff: PlaybackEngineHandoff, at: Date) {
        guard loaded != nil else { return }
        ahead = nil
        // The old engine can no longer confirm its seek. The replacement
        // repositions to the last heard time when it becomes ready.
        if queue.playingInOrder { loaded?.place.cancelMove() }
        loaded?.place.stay(at: handoff.position)
        loaded?.place.lostFile()
        loaded?.hasMedia = true
        loaded?.loadGeneration = handoff.generation
        loaded?.hasBeenReady = false
        loaded?.isTold = false
        loaded?.wasMovedAhead = false
        let atStart = handoff.position == 0 && position == 0
        loaded?.isInPlace = atStart
        loaded?.isWanted = handoff.resumePlayback
        lastTransportStatus = .paused
        if handoff.resumePlayback {
            startIfAble()
        }
        changed(at: at)
    }

    /// The asset duration can arrive after ready, even while a fallback read is in flight.
    private func selectBookChapters() {
        guard let loaded, let book = loaded.recording.book, loaded.hasBeenReady else { return }
        let chapters = book.chapters(catalog: coordinator.activeSource?.book?.chapters ?? [], duration: loaded.duration)
        self.loaded?.chapters = chapters.selected
        if chapters.needsEmbedded { readChapters() }
    }

    /// Reads the chapters held in the loaded file, once it is ready, off the main queue: playback never waits for it.
    /// A stored copy is read too as it takes the stream's place, as it can differ (ADR 2). A file with none, or a read
    /// that fails, changes nothing. What arrives once another episode, or another of its files, is loaded is thrown
    /// away.
    private func readChapters() {
        guard let loaded, let url = coordinator.loadedURL, let asset = coordinator.chapterAsset,
              url != loaded.chaptersFrom else { return }
        self.loaded?.chaptersFrom = url
        let number = loaded.number
        let from: LogValue = loaded.source.isCopy ? "stored" : "stream"
        Task { [weak self] in
            let result: Result<[FoundChapter], Error>
            do {
                result = .success(try await ChapterReader.read(asset))
            } catch {
                result = .failure(error)
            }
            self?.chaptersRead(result, number: number, url: url, from: from)
        }
    }

    private func chaptersRead(_ result: Result<[FoundChapter], Error>, number: Int, url: URL, from: LogValue) {
        guard loaded?.number == number, loaded?.chaptersFrom == url else { return }
        switch result {
        case .success(let found):
            let chapters: [EmbeddedChapter]
            let previous = loaded?.chapters
            if let book = activeBook {
                book.embedded = found
                selectBookChapters()
                chapters = loaded?.chapters ?? []
            } else {
                chapters = EmbeddedChapters.reported(found)
                if !chapters.isEmpty { loaded?.chapters = chapters }
            }
            // How many, and never their titles, which come from the publisher.
            record("chapters read", ["found": .whole(found.count), "chapters": .whole(chapters.count), "from": from])
            guard previous != loaded?.chapters else { return }
            // JavaScript is told as it is of any change: not in the background, where it asks on its return.
            tellOfChange()
        case .failure(let error):
            record("chapters not read", ["error": .failure(Failure(error)), "from": from])
            // Read again if the file is loaded afresh.
            loaded?.chaptersFrom = nil
        }
    }

    private func durationChanged(generation: Int, duration: Double) {
        guard generation == loaded?.loadGeneration, duration.isFinite, duration > 0, duration != loaded?.duration else {
            return
        }
        loaded?.duration = duration
        selectBookChapters()
        changed()
    }

    /// The engine says that this file has ended. Only if the episode played to its end is it finished (`Place.end`):
    /// a failure or a skip doesn't make it so, nor does a start past the end.
    private func ended(generation: Int, at: Date) {
        // Told of this only once another had taken its place, as when the listener skips just as it ends.
        if let left, left.generation == generation, at <= left.at {
            self.left = nil
            endedBeforeItWasLeft(left, at: at)
            return
        }
        // It isn't told of twice.
        guard let loaded, generation == loaded.loadGeneration, loaded.hasMedia, !loaded.isAtEnd else { return }
        // A paused scrub to the end can produce the same notification as playback.
        // A completed rewind can also overtake a notification from before the seek.
        if let book = loaded.recording.book {
            guard isToPlayOn(after: at), !book.seeking, at >= book.lastSeekAt else { return }
        }
        if queue.playingInOrder {
            guard !loaded.place.isMoving, at >= loaded.lastSequenceSeek else { return }
        }
        switch loaded.place.end(at: at, length: loaded.duration) {
        case .here:
            endedHere(loaded.recording.episode, at: at)
        case .since(let end):
            // What the listener did since stands: it plays on from there, and nothing takes its place.
            record("ended", at: at, ["end": .seconds(end), "moved-since": .flag(true)])
            if let item = loaded.recording.episode { hasFinished(item, position: end, at: at) }
            playOnWhereMoved(endedAt: at)
        case .unplayed:
            // A book has one recording. It can play to its end before the first periodic tick.
            if loaded.recording.book != nil, !loaded.place.isMoving {
                endedHere(nil, at: at)
            } else {
                endedUnplayed(at: at)
            }
        case .elsewhere:
            record("ended, but already moved elsewhere", at: at)
            playOnWhereMoved(endedAt: at)
        }
    }

    /// The loaded file ended, but the episode has been moved, or is to be. The player pauses at each end all the same,
    /// and a move doesn't start it again. So if nothing known has stopped the episode, it plays on from where it was
    /// moved, which stays its place.
    private func playOnWhereMoved(endedAt: Date) {
        guard isToPlayOn(after: endedAt) else {
            changed()
            return
        }
        askForBackgroundTime()
        // The player may say that it has paused only after this, which then isn't a pause that nobody asked for.
        stopFile()
        // It starts once any move still to be made has been (`moved`). This isn't the listener's play, as in
        // `endedHere`.
        start()
    }

    private func endedBeforeItWasLeft(_ left: Left, at: Date) {
        let end: Double
        switch left.place.end(at: at, length: left.duration) {
        case .here: end = left.position
        case .since(let place): end = place
        case .unplayed, .elsewhere: return
        }
        log.record("ended", at: at, about: .episode(left.item.id), ["t": .seconds(end)])
        hasFinished(left.item, position: end, at: at)
        tellOfChange()
    }

    /// The place was at or past the file's end, and the file's length wasn't known before it played, or was wrong.
    /// It plays on from a little before there. If that ends at once too, there is nothing more to play, so that is an
    /// end. Otherwise it could go on for ever, and nothing queued after it would play.
    private func endedUnplayed(at: Date) {
        // Paused, it is left as it is. It is dealt with once it is played.
        guard isToPlayOn(after: at) else { return }
        askForBackgroundTime()
        stopFile()
        let place = Place.broughtBack(position, length: coordinator.duration ?? .nan)
        record("ended with nothing played, so moved back", at: at, ["to": .seconds(place)])
        events.moved()
        move(to: place, fit: .broughtBack)
        // This isn't the listener's play, as in `endedHere`.
        start()
    }

    /// Whether something is to play now that the loaded file has ended. Anything known to have stopped it means that
    /// it isn't: `halt` forgets when the player paused itself.
    private func isToPlayOn(after endedAt: Date) -> Bool {
        Place.End.isToPlayOn(
            isWanted: loaded?.isWanted == true, pausedItself: loaded?.pausedItself, endedAt: endedAt
        )
    }

    private func endedHere(_ item: Item?, at: Date) {
        // Before anything that takes time. There is no sound until the next one starts, and iOS could suspend the app
        // before then. It is held until that plays (`changed`).
        askForBackgroundTime()
        record("ended", at: at)
        events.stopped()
        let playsNext = isToPlayOn(after: at)
        if item == nil {
            let end = loaded?.duration ?? playerSeconds
            loaded?.place.played(to: end, at: at)
        }
        stopFile()
        recordEngineSummary(at: at)
        loaded?.isWanted = false
        selection += 1
        loaded?.isAtEnd = true
        // Its place is stored with its end, and not by itself.
        loaded?.place.takeChange()
        let place = position
        if let item { hasFinished(item, position: place, at: at) }
        else { storeBook(position: place, at: at, finished: true) }
        guard moveOn(after: "end") else {
            if let item { checkpoint(item, position: place, at: at) }
            // Nothing follows, so nothing is to start later.
            interruptions.forget()
            changed()
            return
        }
        loaded?.recovery.isMovedOnTo = true
        // This isn't the listener's play, so what is known of interruptions and of the output stands. If it is left
        // paused, an interruption that is open may still carry on with it, and a lost output can't.
        if playsNext && status != .failed { start() } else { changed() }
    }

    private func engineFailed(generation: Int, error: Error?, at: Date) {
        guard generation == loaded?.loadGeneration else { return }
        fileFailed(error, at: at)
    }

    /// The file failed to load, or to play on.
    private func fileFailed(_ error: Error?, at: Date) {
        guard let loaded, !loaded.hasFailed else { return }
        // Restoring a completed sequence needs no audio. A missing stream only matters on replay.
        if queue.playingInOrder && loaded.isAtEnd {
            removeFile()
            changed()
            return
        }
        let failure = Failure(error)
        let isNetwork = loaded.source.isNetworkAtFault(for: failure, isOnline: isOnline)
        let hadJustPaused = loaded.pausedItself.map { abs(at.timeIntervalSince($0)) < Self.pauseBeforeFailure } ?? false
        // `halt` forgets when it paused, so this is never a pause whose cause is known.
        let isWanted = (loaded.isWanted || hadJustPaused) && !failure.isRestart
        // iOS may say that it restarted what plays audio only after this.
        if failure.isRestart { interruptions.forget() }
        // A host can send something that can't be played as a file. Its stream may still play.
        if !failure.isRestart, !loaded.hasBeenReady, self.loaded?.source.neverBecameReady() == true {
            record("stored copy can't be played, so streaming", at: at, ["error": .failure(failure)])
            self.loaded?.isWanted = isWanted
            loadFile(resetFallback: true)
            startIfAble()
            changed()
            return
        }
        // This takes the file away, so that a second report of the same failure is not another one.
        removeFile()
        storePlace()
        let step: Recovery.Step?
        if let book = loaded.recording.book {
            let problem = error as? BookStreamError
            step = self.loaded?.recovery.bookFailed(problem, wanted: isWanted)
            if step == .giveUp {
                book.problem = BookPlaybackProblem(problem)
            }
        } else if queue.playingInOrder {
            // Keep the checkpoint and wait for an explicit Retry or Next, even after reconnect.
            step = .giveUp
        } else {
            step = self.loaded?.recovery.failed(wanted: isWanted, network: isNetwork)
        }
        self.loaded?.failure = failure
        var details: LogDetails = ["error": .failure(failure), "online": .flag(isOnline)]
        var isTryingAgain = false
        switch step {
        case .tryAgain(let seconds):
            isTryingAgain = true
            details.add("again-in", .seconds(seconds))
            self.loaded?.isWanted = true
            retry = after(seconds) { $0.tryAgain() }
        case .giveUp:
            details.add("again-in", "never")
            interruptions.forget()
            self.loaded?.isWanted = false
            self.loaded?.hasFailed = true
        case .whenPlayed, nil:
            details.add("again-in", "when-played")
            self.loaded?.isWanted = false
        }
        if events.failed(isTryingAgain: isTryingAgain, at: at) { record("failed", at: at, details) }
        changed()
    }

    /// Loads the file afresh and plays it on, without waiting any longer.
    private func tryAgain() {
        guard loaded?.isWanted == true else { return }
        if events.retried(at: Date()) { record("trying again") }
        loadFile(resetFallback: false)
        startIfAble()
        changed()
    }

    private func cancelRetry() {
        retry?.cancel()
        retry = nil
    }

    // MARK: - A file that stops without failing

    /// While the file has stopped, waits to load it afresh. The player usually carries on by itself before then.
    private func watchForStuck(wait: TimeInterval? = nil) {
        guard status == .waiting, retry == nil, let usual = loaded?.recovery.stuckWait else {
            stuck?.cancel()
            stuck = nil
            return
        }
        if wait == nil, stuck != nil { return }
        stuck?.cancel()
        stuck = after(wait ?? usual) { $0.wasStuck() }
    }

    private func wasStuck() {
        stuck = nil
        // With no network there is nothing to load from: it is looked at again when the network is back.
        if isOnline, status == .waiting, retry == nil {
            if events.retried(at: Date()) { record("stuck, so loading again") }
            loaded?.recovery.wasStuck()
            loadFile(resetFallback: false)
            startIfAble()
        }
        changed()
    }

    private func observeNetwork() {
        #if os(iOS)
        network.pathUpdateHandler = { [weak self] path in
            let isOnline = path.status == .satisfied
            DispatchQueue.main.async { self?.networkChanged(isOnline: isOnline) }
        }
        network.start(queue: .main)
        #endif
    }

    func networkChanged(isOnline: Bool) {
        // A Wi-Fi to cellular handoff may produce two satisfied paths in a row.
        guard isOnline != self.isOnline else {
            if isOnline, activeBook != nil, retry != nil { tryAgain() }
            return
        }
        self.isOnline = isOnline
        record(isOnline ? "online" : "offline")
        guard isOnline else {
            if queue.playingInOrder && status == .waiting { changed() }
            return
        }
        queue.mayFetchAheadAgain()
        lockScreen.fetchMissingArtwork()
        if retry != nil { tryAgain() } else { watchForStuck(wait: Recovery.stuckWaitOnline) }
    }

    // MARK: - What the engine coordinator reports

    private func observeCoordinator() {
        coordinator.positionProvider = { [weak self] in self?.position ?? 0 }
        coordinator.playbackIntentProvider = { [weak self] in self?.loaded?.isWanted == true }
        coordinator.onEngineSwitched = { [weak self] handoff, at in
            self?.engineSwitched(handoff, at: at)
        }
        coordinator.onEngineSelected = { [weak self] details, at in
            self?.record("engine selected", at: at, details)
        }
        coordinator.onFallbackLogged = { [weak self] details, at in
            self?.record("engine fallback", at: at, details)
        }
        var engineCallbacks = PlaybackEngineCallbacks()
        engineCallbacks.onReady = { [weak self] generation, info, at in
            self?.engineReady(generation: generation, info: info, at: at)
        }
        engineCallbacks.onDurationChanged = { [weak self] generation, duration in
            self?.durationChanged(generation: generation, duration: duration)
        }
        engineCallbacks.onStatusChanged = { [weak self] generation, status, _, pausedItself, at in
            self?.engineStatusChanged(generation: generation, status: status, pausedItself: pausedItself, at: at)
        }
        engineCallbacks.onPeriodicPosition = { [weak self] _, _ in
            guard let self else { return }
            if self.status == .playing, self.activeBook?.checkpointDue(at: self.clock()) == true {
                self.storePlace()
            } else {
                self.played()
            }
        }
        engineCallbacks.onEnded = { [weak self] generation, at in
            self?.ended(generation: generation, at: at)
        }
        engineCallbacks.onFailed = { [weak self] generation, error, at in
            self?.engineFailed(generation: generation, error: error, at: at)
        }
        engineCallbacks.onStalled = { [weak self] generation, at in
            self?.engineStalled(generation: generation, at: at)
        }
        engineCallbacks.onNetworkError = { [weak self] generation, failure, at in
            self?.networkError(failure, generation: generation, at: at)
        }
        engineCallbacks.onPrefetchFailed = { [weak self] token, error, at in
            self?.fileAheadFailed(token: token, error: error, at: at)
        }
        engineCallbacks.onAudioSessionInterrupted = { [weak self] at in
            self?.interrupted(isClear: true, at: at)
        }
        engineCallbacks.onStretchSummary = { [weak self] summary, at in
            self?.recordEngineSummary(summary, at: at)
        }
        engineCallbacks.onLog = { [weak self] what, at, details in
            self?.record(what, at: at, details)
        }
        coordinator.callbacks = engineCallbacks
    }

    private func engineStatusChanged(
        generation: Int,
        status: PlaybackEngineTransportStatus,
        pausedItself: Bool,
        at: Date
    ) {
        guard generation == loaded?.loadGeneration else { return }
        if status == lastTransportStatus && !pausedItself {
            noteStatus(at: at)
            return
        }
        lastTransportStatus = status
        // Nobody here asked for this, as they would not have left it told to play: a call, say, or lost headphones.
        // iOS may say which only after this. A failed file can look the same at first (`pauseBeforeFailure`).
        if pausedItself, loaded?.isTold == true {
            interruptions.pausedItself(at: at)
            halt(by: "unknown", at: at)
            loaded?.pausedItself = at
        } else {
            changed(at: at)
        }
    }

    private func engineStalled(generation: Int, at: Date) {
        guard generation == loaded?.loadGeneration else { return }
        record(events.stalled(at: at), at: at)
    }

    /// Writes a line if the episode now plays, or no longer does, and keeps what it is doing for the next launch.
    private func noteStatus(at date: Date) {
        // It can be told late of a change to the episode before. Its status is the loaded one's all the same.
        let at = max(date, loaded?.since ?? date)
        let status = status
        let isOutOfAudio = coordinator.isOutOfAudio
        record(events.changed(to: status, isOutOfAudio: isOutOfAudio, at: at), at: at)
        log.playback(status, at: loaded.map { _ in position })
    }

    private func record(_ event: PlaybackEvents.Event?, at: Date) {
        switch event {
        case .started:
            let details: LogDetails = ["speed": .number(Double(speed))]
            record("playing", at: at, details + session.details)
        case .paused:
            record("paused", at: at, ["by": .word(loaded?.stoppedBy ?? "unknown")])
            recordEngineSummary(at: at)
        case .stalled:
            let buffered: LogValue = coordinator.bufferedSeconds.map { LogValue.seconds($0) } ?? "unknown"
            record("stalled", at: at, [
                "buffered": buffered, "speed": .number(Double(speed)), "online": .flag(isOnline)
            ])
        case .recovered(let seconds, let retries):
            record("recovered", at: at, ["after": .seconds(seconds), "retries": .whole(retries)])
        case nil:
            break
        }
    }

    /// Takes up where it is now, if it is playing.
    private func played() {
        guard status == .playing else { return }
        let seconds = playerSeconds
        loaded?.place.played(to: seconds)
        // Read first: the next line can't look at what it is changing.
        let position = position
        loaded?.recovery.played(to: position)
        let now = Date()
        record(events.played(to: position, at: now), at: now)
        if let nowPlaying { lockScreen.played(to: nowPlaying) }
        fetchAhead()
        tellOfChange()
    }

    /// One line for what Smart Speed did since the last, if it did anything, as a stretch of playing ends.
    private func recordEngineSummary(at: Date = Date()) {
        guard let summary = coordinator.takeStretchSummary(at: at) else { return }
        recordEngineSummary(summary, at: at)
    }

    private func recordEngineSummary(_ summary: PlaybackEngineStretchSummary, at: Date) {
        record("smart speed", at: at, summary.logDetails)
    }

    /// Once for each that differs from the one before, as they can come often.
    private func networkError(_ failure: Failure, generation: Int, at: Date) {
        guard generation == loaded?.loadGeneration, failure.summary != loaded?.networkError else { return }
        loaded?.networkError = failure.summary
        record("network error", at: at, ["error": .failure(failure)])
    }

    private func startTicks() {
        let timer = DispatchSource.makeTimerSource(queue: .main)
        timer.schedule(deadline: .now() + .seconds(Self.tickSeconds), repeating: .seconds(Self.tickSeconds))
        timer.setEventHandler { [weak self] in
            MainActor.assumeIsolated {
                guard let self, self.coordinator.transportStatus != .paused else { return }
                self.noteStatus(at: Date())
            }
        }
        timer.resume()
        ticks = timer
    }

    // MARK: - Interruptions, and a lost output

    private func setUpSession() {
        do {
            try session.setUp()
        } catch {
            record("session not set up", ["error": .failure(Failure(error))])
        }
    }

    private func heard(_ event: SessionEvent, at: Date) {
        switch event {
        case .interrupted(let isClear):
            interrupted(isClear: isClear, at: at)
        case .resumeRecommended(let shouldResume):
            follow(interruptions.recommended(shouldResume), at: at)
        case .olderEnded(let shouldResume):
            follow(interruptions.olderEnded(shouldResume: shouldResume, at: at), at: at)
        case .outputDisconnected:
            outputLost(at: at)
        case .outputChanged(let isOldGone, let wasOnPhone):
            let isOnPhone = session.isOnPhone
            let isLost = interruptions.outputChanged(
                isOldGone: isOldGone, wasOnPhone: wasOnPhone, isOnPhone: isOnPhone,
                isPlaying: loaded?.isWanted == true
            )
            if isLost { outputLost(at: at) }
        case .mediaServicesLost:
            interruptions.forget()
            halt(by: "media-services", at: at)
        case .mediaServicesReset:
            makePlayerAgain(at: at)
        }
    }

    /// Something else has the audio. iOS may have paused the player already, or be about to.
    private func interrupted(isClear: Bool, at: Date) {
        let isNew = interruptions.began(wasPlaying: loaded?.isWanted == true, isClear: isClear, at: at)
        record("interrupted", at: at, [
            "number": .whole(interruptions.number), "new": .flag(isNew),
            "carry-on": interruptions.whyNot.map { LogValue.word($0.word) } ?? "if-iOS-says"
        ])
        halt(by: "interruption", at: at)
    }

    /// Does what was made of iOS saying that an interruption is over.
    private func follow(_ answer: Interruptions.Answer, at: Date) {
        switch answer {
        case .carryOn:
            carryOn(at: at)
        case .wait(let number):
            // A paused app can be suspended at any time.
            askForBackgroundTime()
            _ = after(Interruptions.olderWait) { player in
                let now = Date()
                if let answer = player.interruptions.waited(number, at: now) { player.follow(answer, at: now) }
            }
        case .stay(let whyNot):
            record("not carrying on", at: at, ["number": .whole(interruptions.number), "why": .word(whyNot.word)])
            changed()
        }
    }

    /// Plays on after an interruption, as iOS said to, and without moving, so that nothing rewinds. If iOS refuses
    /// the audio, it stays paused, and isn't tried again until iOS says something more.
    private func carryOn(at: Date) {
        // Before anything that takes time.
        askForBackgroundTime()
        record("carrying on", at: at, [
            "number": .whole(interruptions.number),
            "after": interruptions.since.map { LogValue.seconds(at.timeIntervalSince($0)) } ?? "unknown"
        ])
        guard activate() else {
            changed()
            return
        }
        // Only now that the session is active is it known where the sound would go.
        let isOnPhone = session.isOnPhone
        guard interruptions.mayStart(isOnPhone: isOnPhone) else {
            outputLost(at: Date())
            return
        }
        interruptions.carriedOn(isOnPhone: isOnPhone)
        start()
    }

    /// Headphones were unplugged, say, or Bluetooth was lost. Only the listener plays it after this.
    private func outputLost(at: Date) {
        interruptions.outputLost()
        record("output lost", at: at, session.details)
        halt(by: "output-lost", at: at)
    }

    /// iOS restarted what plays audio, so the player it had can't be used again. Apple says not to play until the
    /// listener asks. The file is loaded afresh then, where it was.
    private func makePlayerAgain(at: Date) {
        interruptions.forget()
        halt(by: "media-services", at: at)
        removeFile()
        coordinator.resetAfterMediaServicesReset()
        lastTransportStatus = .paused
        setUpSession()
        changed(at: at)
    }

    // MARK: - The place, stored

    private func startStoring() {
        let timer = DispatchSource.makeTimerSource(queue: .main)
        timer.schedule(deadline: .now() + .seconds(Self.storeSeconds), repeating: .seconds(Self.storeSeconds))
        timer.setEventHandler { [weak self] in
            MainActor.assumeIsolated {
                if self?.activeBook == nil { self?.storePlace() }
            }
        }
        timer.resume()
        storing = timer
    }

    /// Stores the place as a listening change, if it has moved since it was last stored, or was loaded. Nothing is
    /// stored for an episode whose file can't be played, wherever it is moved to.
    private func storePlace() {
        // Where it is now, if it is playing, and not where it was last seen.
        played()
        guard loaded?.hasFailed == false, activeBook?.seeking != true,
              !queue.playingInOrder || loaded?.place.isMoving == false,
              let place = loaded?.place.takeChange() else { return }
        if let item = loaded?.recording.episode {
            changes.performBatch {
                changes.addPosition(place.seconds, episodeId: item.id, podcastId: item.podcastId, at: place.at)
                checkpoint(item, position: place.seconds, at: place.at)
            }
        } else {
            storeBook(position: place.seconds, at: place.at)
        }
    }

    private func checkpoint(_ item: Item, position: Double, at: Date) {
        guard queue.playingInOrder else { return }
        changes.addSequence(position, episodeId: item.id, podcastId: item.podcastId, at: at,
                            sequenceState: loaded?.isAtEnd == true ? "caughtUp" : nil,
                            subscription: item.episode["subscription"] as? String)
    }

    private func storeBook(position: Double, at: Date, finished: Bool = false) {
        guard let book = activeBook else { return }
        bookChanges += 1
        changes.addBook(book.metadata.id, owner: book.owner, position: position, finished: finished, at: at)
    }

    // MARK: - The app

    func enterBackground() {
        isInBackground = true
        storePlace()
    }

    private func observeApp() {
        #if os(iOS)
        // The phone sends one "active" as it is locked, so these two alone say whether the app has left.
        observers.observe(UIApplication.didEnterBackgroundNotification) { [weak self] _, _ in
            self?.enterBackground()
        }
        observers.observe(UIApplication.willEnterForegroundNotification) { [weak self] _, _ in
            self?.isInBackground = false
            if self?.retry != nil { self?.tryAgain() }
            self?.lockScreen.fetchMissingArtwork()
            self?.tellOfChange()
        }
        #endif
    }

    /// Whatever may follow from the state having changed.
    private func changed(at: Date = Date()) {
        // It has no sound, so nothing is lost by playing a copy that has come since, even with no network.
        if status == .waiting, retry == nil, changeToCopy() { startIfAble() }
        // A stream may stall indefinitely without an engine error. Let buffered
        // audio play out, then stop at the last confirmed place.
        if queue.playingInOrder, !isOnline, status == .waiting, loaded?.hasMedia == true,
           loaded?.source.isCopy == false {
            fileFailed(URLError(.notConnectedToInternet), at: at)
            return
        }
        noteStatus(at: at)
        // Before the app can be suspended.
        if status == .waiting || interruptions.isWaiting || isMovingOn {
            askForBackgroundTime()
        } else {
            endBackgroundTime()
        }
        watchForStuck()
        fetchAhead()
        showOnLockScreen()
        tellOfChange()
    }

    /// Once for all that changes together.
    private func tellOfChange() {
        guard !willTellOfChange else { return }
        willTellOfChange = true
        DispatchQueue.main.async {
            self.willTellOfChange = false
            if !self.isInBackground { self.onChange?() }
        }
    }

    private func showOnLockScreen() {
        lockScreen.setHasNext(activeBook == nil && queue.next(after: loadedId) != nil)
        lockScreen.show(nowPlaying, artwork: loaded?.recording.episode?.artwork, book: bookId)
    }

    private var nowPlaying: NowPlaying? {
        guard let loaded else { return nil }
        let title: String, artist: String?, duration: Double?
        switch loaded.recording {
        case .episode(let item): (title, artist, duration) = (item.title, item.podcast, item.duration)
        case .book(let book): (title, artist, duration) = (book.metadata.title, book.metadata.author, book.metadata.duration)
        }
        return NowPlaying(
            title: title, podcast: artist, position: position,
            fileDuration: loaded.duration, feedDuration: duration, speed: Double(speed),
            rate: SmartSpeedController.lockScreenRate(status: status, baseSpeed: speed)
        )
    }

    /// Asks iOS not to suspend the app while the audio loads. Once it plays,
    /// the background audio mode keeps the app running.
    private func askForBackgroundTime() {
        #if os(iOS)
        guard backgroundTime == .invalid else { return }
        backgroundTime = UIApplication.shared.beginBackgroundTask(withName: "Start audio") { [weak self] in
            self?.record("background time ran out")
            self?.endBackgroundTime()
        }
        if backgroundTime == .invalid { record("background time refused") }
        #endif
    }

    private func endBackgroundTime() {
        #if os(iOS)
        guard backgroundTime != .invalid else { return }
        UIApplication.shared.endBackgroundTask(backgroundTime)
        backgroundTime = .invalid
        #endif
    }

    // MARK: - Helpers

    private func after(
        _ seconds: TimeInterval, _ action: @escaping @MainActor (QueuePlayer) -> Void
    ) -> DispatchWorkItem {
        let work = DispatchWorkItem { [weak self] in
            MainActor.assumeIsolated { if let self { action(self) } }
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + seconds, execute: work)
        return work
    }

    private func record(_ what: StaticString, at: Date = Date(), _ details: LogDetails = [:]) {
        var all: LogDetails = [:]
        // The log names the episode that was loaded then. This is where the one loaded now is.
        if let loaded, at >= loaded.since { all.add("t", .seconds(position)) }
        log.record(what, at: at, all + details)
    }
}
