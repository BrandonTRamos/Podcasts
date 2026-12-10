import AVFoundation
import Network
import UIKit

/// Plays one episode at a time, streamed or stored on the phone, with Apple's
/// queue player, and writes what happens in the playback log. It never waits for
/// JavaScript: what must happen while the phone is locked happens here. So it
/// stores the listener's place too, and each episode as it finishes or is
/// taken from the queue, for JavaScript to take when it next runs.
///
/// It holds the upcoming queue, as JavaScript last gave it. When an episode
/// ends, this moves on to the next one itself. Apple's player never does: it
/// pauses at each end. By itself, it would drop a file that failed and play
/// the one after it, start one with no check of where the sound goes, and
/// change its file at a time of its own, when its position is no longer the
/// old one's. So it changes its file only here, once it is stopped and the
/// place of the episode left is settled. `startIfAble` starts the next one
/// only once its file is where it is to start. The next file is fetched
/// ahead, to be quicker to start. With nothing queued, an episode stays
/// loaded at its end.
///
/// What can be told without Apple's audio classes is decided elsewhere, where
/// it is unit tested: which episode is next, and what follows an end
/// (`UpcomingQueue`), where the episode is (`Place`), and what to do when its
/// file fails (`Recovery`, `Failure`), whether to carry on after something
/// else has stopped it (`Interruptions`), which changes are worth a line in
/// the log (`PlaybackEvents`), and how Voice Boost and Smart Speed shape audio
/// and modulate playback rate (`VoiceBoostProcessor`, `SmartSpeedController`,
/// `SmartSpeedSchedule`, `SmartSpeedRatePolicy`).
///
/// **Every pause that the listener or iOS makes goes through `halt`**, which
/// leaves the episode not wanted. What this does to the player by itself
/// doesn't: as it changes its file, moves one that isn't ready, comes to an
/// end, gives up on a file that fails, temporarily raises and restores
/// `player.rate` during sustained silence for Smart Speed (without changing
/// `speed`, `player.defaultRate`, or whether the episode is wanted), and if
/// the player starts by itself.
///
/// **Only `startIfAble` starts the player, and never for an episode that isn't
/// wanted.** `start` makes one wanted. It is called by `play`, as the listener
/// asked, by `carryOn`, as iOS said to, and after an end, if `isToPlayOn` says
/// that nothing known has stopped it. The one other way is a file that fails
/// just as the player pauses for no known reason: it was wanted until then.
///
/// There is one of these, for as long as the app runs, whatever becomes of
/// its window (`AudioPlugin`).
@MainActor
final class QueuePlayer {
    struct Item: QueueItem {
        let id: String
        let podcastId: String
        /// Its stream's, which is `https`. Nil if the address given was not valid.
        let url: URL?
        /// Its stored copy's, as JavaScript last knew.
        var copy: URL?
        let title: String
        /// As JavaScript gave it, for a page that joins later to show.
        let episode: [String: Any]

        var podcast: String? { episode["podcastTitle"] as? String }
        var artwork: URL? { (episode["artworkUrl"] as? String).flatMap { URL(string: $0) } }
        /// From the feed, in seconds.
        var duration: Double? { episode["durationSeconds"] as? Double }
    }

    private struct Loaded {
        var item: Item
        /// Tells this load of it from any other, even of the same episode.
        let number: Int
        let since: Date
        /// Its file, or nil while there is none: it has failed, and not been loaded afresh since.
        var file: AVPlayerItem?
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
        /// The player has been told to play the file. If it stops after that, nobody here asked it to.
        var isTold = false
        var isAtEnd = false
        var hasFailed = false
        var place: Place
        var recovery = Recovery()
        var duration: Double?
        var failure: Failure?
        /// The last that its line in the log gave.
        var networkError: String?
        /// When the player last paused with nobody here asking it to, if its file may be why (`pauseBeforeFailure`).
        var pausedItself: Date?
        /// What stopped it last, for the log.
        var stoppedBy: StaticString = "listener"
        /// The chapters held in its file, once read (`readChapters`). None until then, and none if it holds none.
        var chapters: [EmbeddedChapter] = []
        /// The file whose chapters were last asked for. Each is read once, but again if that failed.
        var chaptersFrom: URL?
        /// The `fileGeneration` for which an audio processing tap mix was last requested.
        var audioMixRequestedForGeneration: Int?
    }

    /// The next episode's file, which the player has after the loaded one's.
    private struct Ahead {
        let item: Item
        /// Which of the episode's files it is.
        let source: EpisodeSource
        let file: AVPlayerItem
        /// Where the file was moved to, in seconds.
        let position: Double
        let observations: [NSKeyValueObservation]
    }

    /// What was loaded before, in case it is only now heard that it had already ended.
    private struct Left {
        weak var file: AVPlayerItem?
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
    /// How often to look at the position while playing, in seconds of the episode.
    private static let positionSeconds = 0.5
    /// The player can say that it has paused just before it says that its file has failed. A pause this short a
    /// time before a failure, in seconds, was part of it: the episode is still wanted.
    private static let pauseBeforeFailure: TimeInterval = 1
    /// A file moved ahead of time has to say that it is this close to where it is to start, in seconds. Otherwise it
    /// is moved again before it plays.
    private static let closeEnough = 0.5
    /// A rate change the player reports this soon after one of Smart Speed's own, in seconds, is taken to be that one.
    private static let smartSpeedRateWindow: TimeInterval = 0.5

    /// Called soon after the state changes, and as the position moves on, but never in the background: JavaScript
    /// is stopped there, and would be told of it all at once when the app comes back.
    var onChange: (@MainActor () -> Void)?

    /// Made again if iOS restarts what plays audio.
    private var player = AVQueuePlayer()
    private let log: PlaybackLog
    private let changes: StoredChanges
    private let downloads: Downloader
    private let observers = Observers()
    private let network = NWPathMonitor()
    private lazy var session: AudioSession = AudioSession(
        record: { [weak self] what, at, details in
            guard let self else { return }
            self.record(what, at: at, details + self.session.details)
        },
        tell: { [weak self] event, at in self?.heard(event, at: at) }
    )
    private var interruptions = Interruptions()
    private lazy var lockScreen = LockScreen(
        keptArtwork: { [weak self] address in self?.downloads.artwork(at: address) },
        use: { [weak self] control in self?.use(control) }
    )
    private var loaded: Loaded?
    /// How many episodes have been loaded, for each to have a number of its own.
    private var loads = 0
    /// Monotonic token incremented whenever `loaded?.file` is assigned, replaced, or cleared, so async
    /// `AVAudioMix` attachment and Smart Speed callbacks never apply stale results across episode switches,
    /// download swaps, or retries.
    private var fileGeneration = 0
    private let audioEffects = AudioEffectsState()
    /// Whether Smart Speed is currently boosting `player.rate` above the listener's base `speed`. Shared with the tap
    /// as it changes, before any `player.rate` change: the tap takes it after a discontinuity.
    private var isSmartSpeedBoosted = false {
        didSet {
            audioEffects.isPlayerBoosted = isSmartSpeedBoosted
            smartSpeedStats.boosting(isSmartSpeedBoosted, at: Date())
        }
    }
    /// What Smart Speed has done since its last line in the log (`recordSmartSpeed`).
    private var smartSpeedStats = SmartSpeedStats()
    /// When Smart Speed last changed the rate itself, and the reasons other than `setRateCalled` that the player has
    /// given for one, each of which has had its line in the log (`observeRate`).
    private var smartSpeedRateChangedAt: Date?
    private var smartSpeedRateReasons: Set<String> = []
    /// Smart Speed transitions reported by the tap, which runs ahead of the playhead, until the playhead reaches them.
    private var smartSpeedSchedule = SmartSpeedSchedule()
    /// Fires as the playhead reaches the next of them. Kept with the player that made it, which can be made again,
    /// as only that one can remove it.
    private var smartSpeedWatch: (player: AVPlayer, token: Any)?
    private var queue = UpcomingQueue<Item>()
    /// How many finished and taken episodes have been stored since the app started, for JavaScript to tell that there
    /// is a new one.
    private var finishedOrTaken = 0
    private var ahead: Ahead?
    private var left: Left?
    /// Between one episode and the next, when there is no sound, and nothing is wanted yet.
    private var isMovingOn = false
    private var events = PlaybackEvents()
    private var speed: Float = 1
    /// How many seconds the lock screen's skip buttons move by. JavaScript gives the listener's own as it starts.
    private var skips = (back: 15.0, forward: 30.0)
    private var isOnline = true
    private var isInBackground = UIApplication.shared.applicationState == .background
    private var lastStatus = AVPlayer.TimeControlStatus.paused
    private var playerObservations: [NSKeyValueObservation] = []
    private var fileObservations: [NSKeyValueObservation] = []
    private var positionObserver: Any?
    private var ticks: DispatchSourceTimer?
    private var storing: DispatchSourceTimer?
    /// Loads a failed file afresh when its wait runs out.
    private var retry: DispatchWorkItem?
    /// Loads a file afresh that has stopped for too long.
    private var stuck: DispatchWorkItem?
    private var willTellOfChange = false
    private var backgroundTime = UIBackgroundTaskIdentifier.invalid

    init(log: PlaybackLog, changes: StoredChanges, downloads: Downloader) {
        self.log = log
        self.changes = changes
        self.downloads = downloads
        setUpSession()
        observePlayer()
        observeRate()
        observeFiles()
        observeApp()
        observeNetwork()
        startTicks()
        startStoring()
        lockScreen.setSkips(back: skips.back, forward: skips.forward)
        showOnLockScreen()
    }

    // MARK: - Controls. `requester` is who asked: the app, or a remote control such as the lock screen.

    /// The loaded episode's, which a command for one episode has to be for (`AudioCommands`).
    var loadedId: String? { loaded?.item.id }

    /// Loads the episode in place of whatever is loaded, at this position.
    ///
    /// If it is what is loaded, JavaScript hadn't heard that this had moved on to it. So the position given is older
    /// than where the episode is, and it stays there.
    func load(_ item: Item, at position: Double, play: Bool) {
        if item.id == loadedId {
            setCopy(item.copy)
            if play {
                queue.played(item.id)
                self.play(by: "app")
            }
            return
        }
        interruptions.forget()
        replaceLoaded(with: item, at: position)
        // Only now, or the one being replaced would have the file of another fetched ahead as its place is stored.
        if play { queue.played(item.id) }
        loadNewFile()
        if play { self.play(by: "app") }
        changed()
    }

    /// Puts this episode in place of the one loaded, paused, and with no file yet. The place of the one loaded is
    /// stored first, while the player still has its file.
    private func replaceLoaded(with item: Item, at position: Double) {
        storePlace()
        player.pause()
        // Any wait is for that one's file.
        cancelRetry()
        stuck?.cancel()
        stuck = nil
        let place = self.position
        if let loaded {
            if !loaded.isAtEnd, !loaded.hasFailed { queue.left(loaded.item.id, at: place) }
            // Where the one that this takes the place of had got to.
            record("replaced")
        }
        events.stopped()
        recordSmartSpeed()
        let now = Date()
        left = nil
        if let loaded, let file = loaded.file, !loaded.isAtEnd {
            left = Left(
                file: file, item: loaded.item, position: place, place: loaded.place, duration: loaded.duration, at: now
            )
        }
        log.loaded(item.id, at: now)
        loads += 1
        invalidateAudioMix()
        loaded = Loaded(
            item: item, number: loads, since: now, source: EpisodeSource(stream: item.url),
            place: Place(at: position.isFinite ? max(position, 0) : 0)
        )
    }

    private func loadNewFile() {
        record("loading", ["from": storedCopy == nil ? "stream" : "stored"])
        loadFile()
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
            loaded?.recovery = Recovery()
        }
        if loaded?.isAtEnd == true { move(to: 0) }
        if loaded?.file == nil || loaded?.file?.status == .failed { loadFile() }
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
        clearSmartSpeed()
        // Known to have been stopped, so a failure just after it is not one while it played.
        loaded?.pausedItself = nil
        // By the rate too, in case the player has started by itself.
        if loaded?.isWanted == true || player.rate != 0 {
            loaded?.stoppedBy = what
            loaded?.isWanted = false
            stopFile()
        }
        storePlace()
        changed(at: at)
    }

    /// A control was used on the lock screen or in Control Center, or a button on headphones or another accessory.
    /// Which of those can't be told.
    private func use(_ control: LockScreen.Control) {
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

    /// JavaScript says that the loaded episode's stored copy is here, or that it has none.
    func setCopy(_ copy: URL?) {
        loaded?.item.copy = copy
    }

    func setSpeed(_ wanted: Float) {
        guard wanted.isFinite else { return }
        speed = min(max(wanted, Self.speeds.lowerBound), Self.speeds.upperBound)
        audioEffects.baseSpeed = speed
        player.defaultRate = speed
        clearSmartSpeed()
        // Giving a paused player a rate would play it.
        if loaded?.isTold == true, player.rate != 0 { player.rate = speed }
        changed()
    }

    func setSkips(back: Double, forward: Double) {
        guard back.isFinite, back > 0, forward.isFinite, forward > 0 else { return }
        skips = (back, forward)
        lockScreen.setSkips(back: back, forward: forward)
        record("skips", ["back": .seconds(back), "forward": .seconds(forward)])
    }

    func setAudioEffects(voiceBoost: Bool, smartSpeed: Bool) {
        let wasSmartSpeed = audioEffects.smartSpeed
        let changedFlags = audioEffects.voiceBoost != voiceBoost || wasSmartSpeed != smartSpeed
        audioEffects.voiceBoost = voiceBoost
        audioEffects.smartSpeed = smartSpeed
        if changedFlags {
            record("audio effects", ["voiceBoost": .flag(voiceBoost), "smartSpeed": .flag(smartSpeed)])
        }
        if !smartSpeed && (wasSmartSpeed || isSmartSpeedBoosted) {
            resetSmartSpeedToBaseRate()
        }
        if audioEffects.hasAnyEffect {
            if let file = loaded?.file, file.status == .readyToPlay {
                attachAudioMixIfNeeded(to: file)
            }
        } else {
            resetSmartSpeedToBaseRate()
            invalidateAudioMix(detachFromFile: true)
        }
    }

    func seek(to seconds: Double) {
        guard loaded != nil, seconds.isFinite else { return }
        let place = max(seconds, 0)
        let file = loaded?.file
        // Chosen in this file, it can be its end. Chosen before the file is ready, it can be past it.
        let isInFile = file?.status == .readyToPlay && place <= (file?.duration.seconds ?? 0)
        events.moved()
        move(to: place, fit: isInFile ? .known : .unknown)
        changed()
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

    func stop() {
        record("stopped")
        storePlace()
        events.stopped()
        interruptions.forget()
        cancelRetry()
        removeFile()
        recordSmartSpeed()
        loaded = nil
        // Nothing more is to be stored for it: what is stored may be about to be forgotten.
        left = nil
        log.loaded(nil, at: Date())
        changed()
    }

    /// The state as JavaScript is given it (`NativeAudioState` in `src/native/audio.ts`), but for its command.
    /// Positions are not rounded: JavaScript compares them with those it gave.
    var state: [String: Any] {
        var all: [String: Any] = ["finishedOrTaken": finishedOrTaken, "queued": queue.entries.count]
        guard let loaded else { return all }
        var state: [String: Any] = [
            "episode": loaded.item.episode,
            "status": status.rawValue,
            "position": position
        ]
        if let duration = loaded.duration { state["duration"] = duration }
        if let failure = loaded.failure { state["error"] = failure.summary }
        if !loaded.chapters.isEmpty { state["chapters"] = loaded.chapters.map(\.forJavaScript) }
        all["loaded"] = state
        return all
    }

    private var status: PlaybackStatus {
        guard let loaded else { return .paused }
        if loaded.hasFailed { return .failed }
        guard loaded.isWanted else { return .paused }
        return loaded.isTold && player.timeControlStatus == .playing ? .playing : .waiting
    }

    private var position: Double {
        let seconds = playerSeconds
        return loaded?.place.position(player: seconds) ?? 0
    }

    /// Where the player says that the loaded episode's file is. Not a number if it has another file, or none, so that
    /// another episode's position is never taken for this one's: `Place` then keeps to what it last had.
    private var playerSeconds: Double {
        guard let file = loaded?.file, player.currentItem === file else { return .nan }
        return player.currentTime().seconds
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

    /// Plays the next queued episode in place of the one loaded, if there is one, keeping the place in that one.
    func next(by requester: StaticString) {
        record("asked for the next", ["by": .word(requester)])
        // Before anything that takes time, as in `play`.
        askForBackgroundTime()
        let hasMovedOn = moveOn(after: "skip")
        // The listener has asked for it, whatever stopped the one before.
        if hasMovedOn { play(by: requester) } else { changed() }
    }

    /// Takes the next episode from the queue, and loads it in place of the one loaded, paused where it is to start.
    /// False if there is none.
    private func moveOn(after what: StaticString) -> Bool {
        isMovingOn = true
        defer { isMovingOn = false }
        // Its place goes first, and then what was taken, in the order that they happened.
        storePlace()
        let (next, taken) = queue.take(after: loaded?.item.id)
        let now = Date()
        for item in taken { wasTaken(item, at: now) }
        guard let next else { return false }
        let ahead = ahead
        replaceLoaded(with: next.item, at: next.position)
        let isFetched = takeFile(from: ahead)
        record("moved on", ["after": .word(what), "fetched-ahead": .flag(isFetched)])
        if !isFetched { loadNewFile() }
        return true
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

    /// Has the player fetch the next episode's file as the loaded one nears its end. It doesn't change what plays.
    private func fetchAhead() {
        // While it moves on, the next one has left the queue, but has yet to be loaded. Its file is still wanted.
        guard !isMovingOn else { return }
        guard let loaded, let file = loaded.file, loaded.isTold, loaded.hasBeenReady, player.currentItem === file else {
            return
        }
        let next = queue.next(after: loaded.item.id)
        // Something else is next now. If only its place or its copy has changed, that is seen to when its turn comes.
        if let ahead, !isSame(ahead.item, as: next?.item) { removeFileAhead() }
        guard ahead == nil, let entry = queue.ahead(
            of: loaded.item.id, position: position, length: loaded.duration, speed: Double(speed)
        ) else { return }
        fetch(entry, from: EpisodeSource(stream: entry.item.url), after: file)
    }

    private func fetch(_ entry: UpcomingQueue<Item>.Entry, from source: EpisodeSource, after file: AVPlayerItem) {
        var source = source
        guard let url = source.choose(copy: storedCopy(of: entry.item)) else {
            // It fails when its turn comes, as any other does.
            queue.failedAhead(entry.item.id)
            return
        }
        let new = makeFile(url)
        guard player.canInsert(new, after: file) else { return }
        let start = entry.position.isFinite ? max(entry.position, 0) : 0
        if start > 0 {
            // Moved before the player has it, it starts from there, whether or not it is ready once it is the
            // player's current file. With no completion handler, as it isn't ready (docs/iphone/listening-changes.md).
            new.seek(
                to: CMTime(seconds: start, preferredTimescale: 1000), toleranceBefore: .zero, toleranceAfter: .zero,
                completionHandler: nil
            )
        }
        ahead = Ahead(
            item: entry.item, source: source, file: new, position: start, observations: observe(new)
        )
        player.insert(new, after: file)
        log.record("fetching ahead", about: .episode(entry.item.id), [
            "from": source.isCopy ? "stored" : "stream", "at": .seconds(start)
        ])
    }

    private func isSame(_ item: Item, as other: Item?) -> Bool {
        item.id == other?.id && item.url == other?.url
    }

    private func removeFileAhead() {
        guard let file = ahead?.file else { return }
        ahead = nil
        // Removing its current file would make it move on. It may have dropped this one already, if it failed.
        if player.currentItem !== file, player.items().contains(file) { player.remove(file) }
    }

    /// Makes the file fetched ahead the loaded episode's, if it is the one to play and hasn't failed. If not, it is to
    /// be loaded afresh. The player is paused, and stays so as it moves on: only `startIfAble` starts it.
    private func takeFile(from fetched: Ahead?) -> Bool {
        // A stored copy can have come, or gone, since it was fetched.
        let copy = storedCopy
        guard let fetched, ahead?.file === fetched.file, isSame(fetched.item, as: loaded?.item),
              fetched.file.status != .failed, !fetched.source.shouldChange(to: copy),
              copy != nil || !fetched.source.isCopy else { return false }
        player.advanceToNextItem()
        guard player.currentItem === fetched.file else { return false }
        ahead = nil
        fileObservations = fetched.observations
        let isAtStart = position == 0 && fetched.position == 0
        invalidateAudioMix()
        loaded?.source = fetched.source
        loaded?.file = fetched.file
        loaded?.wasMovedAhead = true
        loaded?.isInPlace = isAtStart
        // It may have been ready for some time.
        if fetched.file.status == .readyToPlay { fileStatusChanged(fetched.file, at: Date()) }
        return true
    }

    /// The next episode's file failed before its turn. It hasn't been played, so it is neither finished nor passed
    /// over: its file is loaded afresh once it is its turn. It is fetched ahead again if its stream is still to be
    /// tried, or once the network is back.
    private func fileAheadFailed(_ failed: Ahead, at: Date) {
        log.record("failed ahead", at: at, about: .episode(failed.item.id), [
            "error": .failure(Failure(failed.file.error)), "online": .flag(isOnline)
        ])
        removeFileAhead()
        var source = failed.source
        if source.neverBecameReady(), let file = loaded?.file, player.currentItem === file,
           let next = queue.next(after: loaded?.item.id), isSame(failed.item, as: next.item) {
            fetch(next, from: source, after: file)
        } else {
            queue.failedAhead(failed.item.id)
        }
    }

    /// Apple's player is said to drop a file that fails, and it could then play the one after it. That is a failure
    /// of the loaded episode, and not its end.
    private func currentFileChanged(at: Date) {
        guard let ahead, player.currentItem === ahead.file, let file = loaded?.file else { return }
        player.pause()
        record("player moved on by itself, so paused", at: at)
        fileFailed(file.error, at: at)
    }

    // MARK: - The file

    /// The episode's copy on the phone, if there is one now. JavaScript may not have run since it came, or went, so
    /// what JavaScript says is looked at only if native code knows of none.
    private var storedCopy: URL? { loaded.flatMap { storedCopy(of: $0.item) } }

    private func storedCopy(of item: Item) -> URL? {
        // The same file as the same URL, however it was written.
        let copies = [downloads.copy(of: item.id), item.copy].compactMap { $0 }.map { URL(filePath: $0.path) }
        return copies.first { FileManager.default.fileExists(atPath: $0.path) }
    }

    /// Loads the stored copy in place of the stream, if there is now one to play. Returns whether it has.
    @discardableResult
    private func changeToCopy() -> Bool {
        let copy = storedCopy
        guard loaded?.file != nil, loaded?.source.shouldChange(to: copy) == true else { return false }
        record("changing to the stored copy")
        loadFile()
        return true
    }

    /// Loads the episode's file afresh, to start from where the episode is: its stored copy if it has one, and its
    /// stream otherwise.
    private func loadFile() {
        cancelRetry()
        removeFile()
        guard loaded != nil else { return }
        let copy = storedCopy
        loaded?.hasBeenReady = false
        guard let url = loaded?.source.choose(copy: copy) else {
            fileFailed(URLError(.badURL), at: Date())
            return
        }
        let file = makeFile(url)
        // At the start, there is nowhere to move to first.
        let isInPlace = position == 0
        invalidateAudioMix()
        loaded?.file = file
        loaded?.isInPlace = isInPlace
        fileObservations = observe(file)
        player.insert(file, after: nil)
    }

    private func makeFile(_ url: URL) -> AVPlayerItem {
        let file = AVPlayerItem(url: url)
        // Keeps speech clear and at its own pitch, at any speed the app offers.
        file.audioTimePitchAlgorithm = .timeDomain
        return file
    }

    private func observe(_ file: AVPlayerItem) -> [NSKeyValueObservation] {
        [
            file.observe(\.status) { [weak self] file, _ in
                let at = Date()
                DispatchQueue.main.async { self?.fileStatusChanged(file, at: at) }
            },
            file.observe(\.duration) { [weak self] file, _ in
                DispatchQueue.main.async { self?.durationChanged(file) }
            }
        ]
    }

    /// Stops the player and takes its files from it, keeping the place. Told of nothing more, they can't fail later.
    private func removeFile() {
        fileObservations = []
        ahead = nil
        invalidateAudioMix(detachFromFile: true)
        loaded?.place.lostFile()
        loaded?.isTold = false
        loaded?.wasMovedAhead = false
        loaded?.isInPlace = false
        loaded?.file = nil
        player.pause()
        player.removeAllItems()
    }

    /// Stops the player where it is, keeping the file.
    private func stopFile() {
        clearSmartSpeed()
        // First, so that the player pausing is known to have been asked for.
        loaded?.isTold = false
        player.pause()
        let seconds = playerSeconds
        loaded?.place.stay(at: seconds)
    }

    /// Starts the player if it is wanted, can start from the right place, and hasn't lost its output.
    private func startIfAble() {
        guard let loaded, loaded.isWanted, loaded.file != nil, loaded.isInPlace, !loaded.place.isMoving,
              !loaded.isTold else { return }
        // This can be some time after it was asked for, as when its file has failed and been loaded again.
        guard interruptions.mayStart(isOnPhone: session.isOnPhone) else {
            outputLost(at: Date())
            return
        }
        clearSmartSpeed()
        self.loaded?.isTold = true
        player.defaultRate = speed
        player.play()
        // Now, and not when told of it: the app may be suspended before then.
        playerStatusChanged(at: Date())
    }

    /// Moves the episode here. A file not ready for that is moved once it is: asking it to move before then, and to
    /// say when it has, may end the app (docs/iphone/native-audio.md).
    private func move(to seconds: Double, fit: Place.Fit = .unknown) {
        loaded?.isAtEnd = false
        resetSmartSpeedToBaseRate()
        guard let move = loaded?.place.move(to: seconds, fit: fit) else { return }
        guard let file = loaded?.file, file.status == .readyToPlay else {
            // Whatever it was about to play is not from here.
            if loaded?.isTold == true {
                loaded?.isTold = false
                player.pause()
            }
            loaded?.isInPlace = false
            return
        }
        file.seek(to: CMTime(seconds: seconds, preferredTimescale: 1000)) { [weak self] finished in
            DispatchQueue.main.async { self?.moved(file, move, finished: finished) }
        }
    }

    /// Moves a file that is ready to where the episode is, if it isn't there yet. A place from another file can be
    /// past this one's end. It is kept as it is until it is played: it is still the listener's place in the other,
    /// and moving it would be a listening change that nobody made.
    private func putInPlace() {
        guard let loaded, let file = loaded.file, file.status == .readyToPlay else { return }
        let place = position
        // One that this file is known to have is left alone, as its length can be a guess that is too short.
        let fitting = loaded.place.fit == .known ? place : Place.fitting(place, length: file.duration.seconds)
        if fitting == place {
            guard !loaded.isInPlace else { return }
            let isThere = abs(file.currentTime().seconds - place) <= Self.closeEnough
            if loaded.wasMovedAhead, !loaded.place.isMoving, isThere {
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

    private func moved(_ file: AVPlayerItem, _ move: Int, finished: Bool) {
        // The file has been replaced, or another move is still to be made.
        guard file === loaded?.file, loaded?.place.arrived(move) == true else { return }
        record("moved", ["finished": .flag(finished)])
        loaded?.isInPlace = true
        startIfAble()
        changed()
    }

    private func fileStatusChanged(_ file: AVPlayerItem, at: Date) {
        if let ahead, file === ahead.file, file.status == .failed { fileAheadFailed(ahead, at: at) }
        guard file === loaded?.file else { return }
        switch file.status {
        case .readyToPlay:
            // One fetched ahead may have been ready already.
            guard loaded?.hasBeenReady == false else { return }
            loaded?.recovery.becameReady()
            loaded?.hasBeenReady = true
            // Without these, Apple promises only 1x to 2x.
            record("ready", at: at, [
                "above2x": .flag(file.canPlayFastForward), "below1x": .flag(file.canPlaySlowForward)
            ])
            durationChanged(file)
            putInPlace()
            readChapters(of: file)
            attachAudioMixIfNeeded(to: file)
            changed()
        case .failed:
            fileFailed(file.error, at: at)
        default:
            break
        }
    }

    /// Reads the chapters held in the loaded file, once it is ready, off the main queue: playback never waits for it.
    /// A stored copy is read too as it takes the stream's place, as it can differ (ADR 2). A file with none, or a read
    /// that fails, changes nothing. What arrives once another episode, or another of its files, is loaded is thrown
    /// away.
    private func readChapters(of file: AVPlayerItem) {
        guard let loaded, let url = (file.asset as? AVURLAsset)?.url, url != loaded.chaptersFrom else { return }
        self.loaded?.chaptersFrom = url
        let number = loaded.number
        let from: LogValue = loaded.source.isCopy ? "stored" : "stream"
        let asset = file.asset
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
            let chapters = EmbeddedChapters.reported(found)
            // How many, and never their titles, which come from the publisher.
            record("chapters read", ["found": .whole(found.count), "chapters": .whole(chapters.count), "from": from])
            guard !chapters.isEmpty, chapters != loaded?.chapters else { return }
            loaded?.chapters = chapters
            // JavaScript is told as it is of any change: not in the background, where it asks on its return.
            tellOfChange()
        case .failure(let error):
            record("chapters not read", ["error": .failure(Failure(error)), "from": from])
            // Read again if the file is loaded afresh.
            loaded?.chaptersFrom = nil
        }
    }

    /// Attaches an `AVAudioMix` with an `MTAudioProcessingTap` off the main queue when any audio effect is active.
    /// Leaves `audioMix` unset when all effects are off, and degrades silently to normal unprocessed playback if
    /// the file's format does not support tap attachment (such as HLS).
    private func attachAudioMixIfNeeded(to file: AVPlayerItem) {
        guard audioEffects.hasAnyEffect, file.audioMix == nil else { return }
        let generation = fileGeneration
        guard loaded?.audioMixRequestedForGeneration != generation else { return }
        audioEffects.baseSpeed = speed
        let isCopy = loaded?.source.isCopy == true
        let from: LogValue = isCopy ? "stored" : "stream"
        loaded?.audioMixRequestedForGeneration = generation
        let asset = file.asset
        let effects = audioEffects
        let onSmartSpeedChange: @Sendable (SmartSpeedTransition) -> Void = { [weak self] transition in
            MainActor.assumeIsolated {
                self?.smartSpeedChanged(transition)
            }
        }
        let onPrepareFailure: @Sendable (AudioProcessingTap.PrepareFailure) -> Void = { [weak self] failure in
            MainActor.assumeIsolated {
                self?.audioTapPrepareFailed(failure, isCopy: isCopy)
            }
        }
        Task { [weak self] in
            let result: Result<AVAudioMix, Error>
            do {
                result = .success(try await AudioProcessingTap.makeAudioMix(
                    for: asset,
                    effects: effects,
                    generation: generation,
                    onSmartSpeedChange: onSmartSpeedChange,
                    onPrepareFailure: onPrepareFailure
                ))
            } catch {
                result = .failure(error)
            }
            self?.audioMixBuilt(result, for: file, generation: generation, from: from)
        }
    }

    /// Invalidates any in-flight or attached audio processing tap for the current file generation
    /// and clears Smart Speed state without altering `player.rate`.
    private func invalidateAudioMix(detachFromFile: Bool = false) {
        fileGeneration += 1
        if detachFromFile { loaded?.file?.audioMix = nil }
        loaded?.audioMixRequestedForGeneration = nil
        clearSmartSpeed()
    }

    /// Clears any active Smart Speed boost, drops the transitions waiting for the playhead, and asks the audio
    /// processing tap to reset its DSP/silence state without altering `player.rate`.
    private func clearSmartSpeed() {
        isSmartSpeedBoosted = false
        smartSpeedStats.cancelRateChange()
        smartSpeedSchedule.clear()
        stopWatchingSmartSpeed()
        audioEffects.requestReset()
    }

    /// Clears any active Smart Speed boost, resets the audio processing tap, and restores `player.rate`
    /// to the listener's base `speed` if a boost was active during uninterrupted playback.
    private func resetSmartSpeedToBaseRate() {
        let wasBoosted = isSmartSpeedBoosted
        clearSmartSpeed()
        if let rate = SmartSpeedRatePolicy.rateOnReset(
            wasBoosted: wasBoosted,
            isTold: loaded?.isTold == true,
            currentRate: player.rate,
            baseSpeed: speed,
            isInterrupted: interruptions.isWaiting
        ) {
            player.rate = rate
        }
    }

    /// Takes a Smart Speed silence/speech transition dispatched from the audio tap on the main queue. The tap sees
    /// audio before it is heard, so it is applied only once the playhead reaches its media time, never earlier.
    private func smartSpeedChanged(_ transition: SmartSpeedTransition) {
        let currentFile = loaded?.file
        guard transition.generation == fileGeneration, currentFile != nil, player.currentItem === currentFile else {
            return
        }
        smartSpeedSchedule.unboostLeadSeconds = SmartSpeedController.unboostLeadSeconds(baseSpeed: speed)
        smartSpeedSchedule.add(transition)
        applyDueSmartSpeed()
    }

    /// Applies the Smart Speed transition due with the playhead where it is, then watches for the next. `reached` is a
    /// time the playhead is known to have reached: a boundary observer's own, which it can fire a little before.
    private func applyDueSmartSpeed(reached: Double = -.infinity) {
        stopWatchingSmartSpeed()
        let seconds = playerSeconds
        // Another file, or none: `clearSmartSpeed` comes with the change.
        guard !seconds.isNaN else { return }
        if let transition = smartSpeedSchedule.takeDue(at: max(seconds, reached)) {
            applySmartSpeed(transition)
        }
        guard let next = smartSpeedSchedule.nextDueTime else { return }
        // Reached while this ran.
        if next <= playerSeconds {
            applyDueSmartSpeed(reached: next)
            return
        }
        let watched: AVPlayer = player
        let time = NSValue(time: CMTime(seconds: next, preferredTimescale: 1000))
        let token = watched.addBoundaryTimeObserver(forTimes: [time], queue: .main) { [weak self] in
            MainActor.assumeIsolated { self?.applyDueSmartSpeed(reached: next) }
        }
        smartSpeedWatch = (watched, token)
    }

    private func stopWatchingSmartSpeed() {
        guard let smartSpeedWatch else { return }
        smartSpeedWatch.player.removeTimeObserver(smartSpeedWatch.token)
        self.smartSpeedWatch = nil
    }

    /// Applies a Smart Speed transition that the playhead has reached. Never sets a non-zero rate on a paused,
    /// stopped, seeking, or interrupted player, and never mutates the listener's base `speed` or `player.defaultRate`.
    private func applySmartSpeed(_ transition: SmartSpeedTransition) {
        let currentFile = loaded?.file
        let hasCurrentItem = currentFile != nil && player.currentItem === currentFile
        let seconds = playerSeconds
        // A stored copy is all there.
        let bufferedSeconds = loaded?.source.isCopy == true
            ? Double.infinity
            : currentFile.map { self.buffered($0) } ?? 0
        let context = SmartSpeedRatePolicy.Context(
            currentGeneration: fileGeneration,
            hasCurrentItem: hasCurrentItem,
            smartSpeedEnabled: audioEffects.smartSpeed,
            isWanted: loaded?.isWanted == true,
            isTold: loaded?.isTold == true,
            status: status,
            currentRate: player.rate,
            baseSpeed: speed,
            lookAheadSeconds: audioEffects.analysedThrough - seconds,
            bufferedSeconds: bufferedSeconds,
            isMoving: loaded?.place.isMoving == true,
            isInterrupted: interruptions.isWaiting
        )
        let wasBoosted = isSmartSpeedBoosted
        let decision = SmartSpeedRatePolicy.decide(transition: transition, context: context)
        if let refusal = decision.refused {
            smartSpeedStats.refused(refusal)
        }
        // Before the rate changes, as the tap takes it after any discontinuity.
        if let nextBoosted = decision.nextBoosted {
            isSmartSpeedBoosted = nextBoosted
        }
        if let rate = decision.rateToApply {
            let now = Date()
            smartSpeedStats.rateChanged(at: now, playhead: seconds, rate: Double(rate), isBoost: transition.isBoosted)
            smartSpeedRateChangedAt = now
            if decision.playsImmediately {
                // Tried in case setting `player.rate` lets the player stop to judge its buffering again. The gap at
                // each rate change stayed (docs/iphone/native-audio.md, build 35.1), and nothing shows that this
                // does harm. Only while it really plays: one out of audio is not made to play.
                player.playImmediately(atRate: rate)
            } else {
                player.rate = rate
            }
            if transition.isBoosted { smartSpeedStats.boosted() }
        }
        if !transition.isBoosted, wasBoosted, let mediaTime = transition.mediaTime {
            smartSpeedStats.left(lateBy: seconds - mediaTime)
        }
    }

    private func audioTapPrepareFailed(_ failure: AudioProcessingTap.PrepareFailure, isCopy: Bool) {
        guard failure.generation == fileGeneration else { return }
        let from: LogValue = isCopy ? "stored" : "stream"
        switch failure.reason {
        case .unsupportedFormat:
            record("audio effects not prepared", ["why": "unsupported-format", "from": from])
        case .componentNotFound(let subType):
            record("audio effects not prepared", [
                "why": "component-not-found", "component": .whole(Int(subType)), "from": from
            ])
        case .audioUnitFailure(let status):
            let osError = NSError(domain: NSOSStatusErrorDomain, code: Int(status))
            record("audio effects not prepared", ["error": .failure(Failure(osError)), "from": from])
        }
    }

    private func audioMixBuilt(
        _ result: Result<AVAudioMix, Error>, for file: AVPlayerItem, generation: Int, from: LogValue
    ) {
        guard generation == fileGeneration, file === loaded?.file else { return }
        switch result {
        case .success(let mix):
            guard audioEffects.hasAnyEffect else {
                loaded?.audioMixRequestedForGeneration = nil
                return
            }
            file.audioMix = mix
        case .failure(let error):
            if let reason = error as? AudioProcessingTap.FailureReason {
                switch reason {
                case .noAudioTrack:
                    record("audio effects not attached", ["why": "no-audio-track", "from": from])
                case .tapCreationFailed(let status):
                    let osError = NSError(domain: NSOSStatusErrorDomain, code: Int(status))
                    record("audio effects not attached", ["error": .failure(Failure(osError)), "from": from])
                }
            } else {
                record("audio effects not attached", ["error": .failure(Failure(error)), "from": from])
            }
        }
    }

    private func durationChanged(_ file: AVPlayerItem) {
        guard file === loaded?.file else { return }
        let duration = file.duration.seconds
        guard duration.isFinite, duration > 0, duration != loaded?.duration else { return }
        loaded?.duration = duration
        changed()
    }

    /// The player says that this file has ended. Only if the episode played to its end is it finished (`Place.end`):
    /// a failure or a skip doesn't make it so, nor does a start past the end.
    private func ended(_ file: AVPlayerItem, at: Date) {
        // Told of this only once another had taken its place, as when the listener skips just as it ends.
        if let left, left.file === file, at <= left.at {
            self.left = nil
            endedBeforeItWasLeft(left, at: at)
            return
        }
        // It isn't told of twice.
        guard let loaded, file === loaded.file, !loaded.isAtEnd else { return }
        switch loaded.place.end(at: at, length: loaded.duration) {
        case .here:
            endedHere(loaded.item, at: at)
        case .since(let end):
            // What the listener did since stands: it plays on from there, and nothing takes its place.
            record("ended", at: at, ["end": .seconds(end), "moved-since": .flag(true)])
            hasFinished(loaded.item, position: end, at: at)
            playOnWhereMoved(endedAt: at)
        case .unplayed:
            endedUnplayed(file, at: at)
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
    private func endedUnplayed(_ file: AVPlayerItem, at: Date) {
        // Paused, it is left as it is. It is dealt with once it is played.
        guard isToPlayOn(after: at) else { return }
        askForBackgroundTime()
        stopFile()
        let place = Place.broughtBack(position, length: file.duration.seconds)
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

    private func endedHere(_ item: Item, at: Date) {
        // Before anything that takes time. There is no sound until the next one starts, and iOS could suspend the app
        // before then. It is held until that plays (`changed`).
        askForBackgroundTime()
        record("ended", at: at)
        events.stopped()
        let playsNext = isToPlayOn(after: at)
        stopFile()
        recordSmartSpeed(at: at)
        loaded?.isWanted = false
        loaded?.isAtEnd = true
        // Its place is stored with its end, and not by itself.
        loaded?.place.takeChange()
        let place = position
        hasFinished(item, position: place, at: at)
        guard moveOn(after: "end") else {
            // Nothing follows, so nothing is to start later.
            interruptions.forget()
            changed()
            return
        }
        loaded?.recovery.isMovedOnTo = true
        // This isn't the listener's play, so what is known of interruptions and of the output stands. If it is left
        // paused, an interruption that is open may still carry on with it, and a lost output can't.
        if playsNext { start() } else { changed() }
    }

    /// The file failed to load, or to play on.
    private func fileFailed(_ error: Error?, at: Date) {
        guard let loaded, !loaded.hasFailed else { return }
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
            loadFile()
            startIfAble()
            changed()
            return
        }
        // This takes the file away, so that a second report of the same failure is not another one.
        removeFile()
        storePlace()
        let step = self.loaded?.recovery.failed(wanted: isWanted, network: isNetwork)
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
        loadFile()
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
            loadFile()
            startIfAble()
        }
        changed()
    }

    private func observeNetwork() {
        network.pathUpdateHandler = { [weak self] path in
            let isOnline = path.status == .satisfied
            DispatchQueue.main.async { self?.networkChanged(isOnline: isOnline) }
        }
        network.start(queue: .main)
    }

    private func networkChanged(isOnline: Bool) {
        guard isOnline != self.isOnline else { return }
        self.isOnline = isOnline
        record(isOnline ? "online" : "offline")
        guard isOnline else { return }
        queue.mayFetchAheadAgain()
        lockScreen.fetchMissingArtwork()
        if retry != nil { tryAgain() } else { watchForStuck(wait: Recovery.stuckWaitOnline) }
    }

    // MARK: - What the player reports

    private func observePlayer() {
        // It never moves on by itself (see the top).
        player.actionAtItemEnd = .pause
        player.defaultRate = speed
        lastStatus = .paused
        playerObservations = [
            player.observe(\.timeControlStatus) { [weak self] _, _ in
                let at = Date()
                DispatchQueue.main.async { self?.playerStatusChanged(at: at) }
            },
            player.observe(\.currentItem) { [weak self] _, _ in
                let at = Date()
                DispatchQueue.main.async { self?.currentFileChanged(at: at) }
            },
            // It can come after the status.
            player.observe(\.reasonForWaitingToPlay) { [weak self] _, _ in
                let at = Date()
                DispatchQueue.main.async { self?.noteStatus(at: at) }
            },
            player.observe(\.status) { [weak self] player, _ in
                let at = Date()
                guard let error = player.error else { return }
                let failure = Failure(error)
                DispatchQueue.main.async { self?.record("player failed", at: at, ["error": .failure(failure)]) }
            }
        ]
        let interval = CMTime(seconds: Self.positionSeconds, preferredTimescale: 1000)
        positionObserver = player.addPeriodicTimeObserver(forInterval: interval, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated { self?.played() }
        }
    }

    private func observeRate() {
        observers.observe(AVPlayer.rateDidChangeNotification) { [weak self] notification, at in
            guard let self, (notification.object as? AVPlayer) === self.player else { return }
            self.pauseIfStartedByItself()
            let reason = notification.userInfo?[AVPlayer.rateDidChangeReasonKey] as? String
            // The app's own changes have lines already. Of the rest, this can be the only sign.
            guard let reason, reason != AVPlayer.RateDidChangeReason.setRateCalled.rawValue else { return }
            // Apple doesn't say which reason `playImmediately(atRate:)` gives. If it is another, Smart Speed's own
            // changes would write a line each: the first with each reason is written, and says so.
            if let changedAt = self.smartSpeedRateChangedAt,
               (0..<Self.smartSpeedRateWindow).contains(at.timeIntervalSince(changedAt)),
               reason != AVPlayer.RateDidChangeReason.audioSessionInterrupted.rawValue {
                guard self.smartSpeedRateReasons.insert(reason).inserted else { return }
                self.record("rate changed", at: at, ["why": .name(reason), "after": "smart-speed"])
                return
            }
            self.record("rate changed", at: at, ["why": .name(reason)])
            // It can come before the session's own notifications. Told of late, it can also be about an
            // interruption that playback has carried on after.
            if reason == AVPlayer.RateDidChangeReason.audioSessionInterrupted.rawValue, self.player.rate == 0 {
                self.interrupted(isClear: true, at: at)
            }
        }
    }

    /// Apple doesn't say whether its player can start again by itself after an interruption. Only `startIfAble`
    /// starts it here, so that nothing plays that isn't to.
    private func pauseIfStartedByItself() {
        // Its rate changes at once with `pause()`, though its status may not.
        guard player.rate != 0, loaded?.isTold != true else { return }
        record("player started by itself, so paused")
        player.pause()
    }

    private func playerStatusChanged(at: Date) {
        pauseIfStartedByItself()
        let status = player.timeControlStatus
        guard status != lastStatus else { return }
        lastStatus = status
        smartSpeedStats.statusChanged(
            isWaiting: status == .waitingToPlayAtSpecifiedRate, isPlaying: status == .playing, at: at
        )
        // Nobody here asked for this, as they would not have left it told to play: a call, say, or lost headphones.
        // iOS may say which only after this. A failed file can look the same at first (`pauseBeforeFailure`). The rate
        // is looked at too, as `play()` sets it at once, and the status may still be the one from before.
        if status == .paused, player.rate == 0, loaded?.isTold == true {
            interruptions.pausedItself(at: at)
            halt(by: "unknown", at: at)
            loaded?.pausedItself = at
        } else {
            changed(at: at)
        }
    }

    /// Writes a line if the episode now plays, or no longer does, and keeps what it is doing for the next launch.
    private func noteStatus(at date: Date) {
        // It can be told late of a change to the episode before. Its status is the loaded one's all the same.
        let at = max(date, loaded?.since ?? date)
        let status = status
        let isOutOfAudio = player.reasonForWaitingToPlay == .toMinimizeStalls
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
            recordSmartSpeed(at: at)
        case .stalled:
            let buffered: LogValue = loaded?.file.map { LogValue.seconds(self.buffered($0)) } ?? "unknown"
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
        checkSmartSpeed(at: seconds)
        tellOfChange()
    }

    /// Makes sure, as it plays, that a Smart Speed boost can end, and notes how far ahead of the playhead the tap
    /// reads and what the last rate change cost (`SmartSpeedStats`).
    private func checkSmartSpeed(at seconds: Double) {
        smartSpeedStats.played(at: Date(), playhead: seconds)
        let ahead = audioEffects.analysedThrough - seconds
        if audioEffects.smartSpeed { smartSpeedStats.sampled(lookAhead: ahead) }
        // The tap is not analysing what plays, so nothing would report the speech that ends the boost.
        if isSmartSpeedBoosted, !(ahead >= 0) {
            smartSpeedStats.watchdogEnded()
            resetSmartSpeedToBaseRate()
            return
        }
        // A boundary observer that never fires must not leave a transition unapplied.
        if let next = smartSpeedSchedule.nextDueTime, next <= seconds {
            applyDueSmartSpeed()
        }
    }

    /// One line for what Smart Speed did since the last, if it did anything, as a stretch of playing ends.
    private func recordSmartSpeed(at: Date = Date()) {
        guard let details = smartSpeedStats.take(
            at: at, rereads: audioEffects.rereads, prepares: audioEffects.prepares
        ) else { return }
        record("smart speed", at: at, details)
    }

    private func observeFiles() {
        observers.observe(AVPlayerItem.didPlayToEndTimeNotification) { [weak self] notification, at in
            guard let file = notification.object as? AVPlayerItem else { return }
            self?.ended(file, at: at)
        }
        observers.observe(AVPlayerItem.failedToPlayToEndTimeNotification) { [weak self] notification, at in
            guard let file = notification.object as? AVPlayerItem, file === self?.loaded?.file else { return }
            self?.fileFailed(notification.userInfo?[AVPlayerItemFailedToPlayToEndTimeErrorKey] as? Error, at: at)
        }
        observers.observe(AVPlayerItem.playbackStalledNotification) { [weak self] notification, at in
            guard let file = notification.object as? AVPlayerItem, file === self?.loaded?.file else { return }
            guard let self else { return }
            self.resetSmartSpeedToBaseRate()
            self.record(self.events.stalled(at: at), at: at)
        }
        observers.observe(AVPlayerItem.newErrorLogEntryNotification) { [weak self] notification, at in
            guard let file = notification.object as? AVPlayerItem, file === self?.loaded?.file else { return }
            file.fetchErrorLog { log in
                guard let entry = log?.events.last else { return }
                // Its comment and address are never looked at. This may not be the entry that this was told of.
                let failure = Failure(NSError(domain: entry.errorDomain, code: entry.errorStatusCode))
                DispatchQueue.main.async { self?.networkError(failure, in: file, at: at) }
            }
        }
    }

    /// Once for each that differs from the one before, as they can come often.
    private func networkError(_ failure: Failure, in file: AVPlayerItem, at: Date) {
        guard file === loaded?.file, failure.summary != loaded?.networkError else { return }
        loaded?.networkError = failure.summary
        record("network error", at: at, ["error": .failure(failure)])
    }

    private func startTicks() {
        let timer = DispatchSource.makeTimerSource(queue: .main)
        timer.schedule(deadline: .now() + .seconds(Self.tickSeconds), repeating: .seconds(Self.tickSeconds))
        timer.setEventHandler { [weak self] in
            MainActor.assumeIsolated {
                guard let self, self.player.timeControlStatus != .paused else { return }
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

    private func heard(_ event: AudioSession.Event, at: Date) {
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
        playerObservations = []
        if let positionObserver { player.removeTimeObserver(positionObserver) }
        player = AVQueuePlayer()
        setUpSession()
        observePlayer()
        changed(at: at)
    }

    // MARK: - The place, stored

    private func startStoring() {
        let timer = DispatchSource.makeTimerSource(queue: .main)
        timer.schedule(deadline: .now() + .seconds(Self.storeSeconds), repeating: .seconds(Self.storeSeconds))
        timer.setEventHandler { [weak self] in
            MainActor.assumeIsolated { self?.storePlace() }
        }
        timer.resume()
        storing = timer
    }

    /// Stores the place as a listening change, if it has moved since it was last stored, or was loaded. Nothing is
    /// stored for an episode whose file can't be played, wherever it is moved to.
    private func storePlace() {
        // Where it is now, if it is playing, and not where it was last seen.
        played()
        guard let item = loaded?.item, loaded?.hasFailed == false, let place = loaded?.place.takeChange() else { return }
        changes.addPosition(place.seconds, episodeId: item.id, podcastId: item.podcastId, at: place.at)
    }

    // MARK: - The app

    private func observeApp() {
        // The phone sends one "active" as it is locked, so these two alone say whether the app has left.
        observers.observe(UIApplication.didEnterBackgroundNotification) { [weak self] _, _ in
            self?.isInBackground = true
            self?.storePlace()
        }
        observers.observe(UIApplication.willEnterForegroundNotification) { [weak self] _, _ in
            self?.isInBackground = false
            if self?.retry != nil { self?.tryAgain() }
            self?.lockScreen.fetchMissingArtwork()
            self?.tellOfChange()
        }
    }

    /// Whatever may follow from the state having changed.
    private func changed(at: Date = Date()) {
        // It has no sound, so nothing is lost by playing a copy that has come since, even with no network.
        if status == .waiting, retry == nil, changeToCopy() { startIfAble() }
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
        lockScreen.setHasNext(queue.next(after: loaded?.item.id) != nil)
        lockScreen.show(nowPlaying, artwork: loaded?.item.artwork)
    }

    private var nowPlaying: NowPlaying? {
        guard let loaded else { return nil }
        return NowPlaying(
            title: loaded.item.title, podcast: loaded.item.podcast, position: position,
            fileDuration: loaded.duration, feedDuration: loaded.item.duration, speed: Double(speed),
            rate: SmartSpeedRatePolicy.lockScreenRate(status: status, baseSpeed: speed)
        )
    }

    /// Asks iOS not to suspend the app while the audio loads. Once it plays,
    /// the background audio mode keeps the app running.
    private func askForBackgroundTime() {
        guard backgroundTime == .invalid else { return }
        backgroundTime = UIApplication.shared.beginBackgroundTask(withName: "Start audio") { [weak self] in
            self?.record("background time ran out")
            self?.endBackgroundTime()
        }
        if backgroundTime == .invalid { record("background time refused") }
    }

    private func endBackgroundTime() {
        guard backgroundTime != .invalid else { return }
        UIApplication.shared.endBackgroundTask(backgroundTime)
        backgroundTime = .invalid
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

    /// How many seconds are loaded past the position.
    private func buffered(_ file: AVPlayerItem) -> Double {
        let now = player.currentTime()
        let range = file.loadedTimeRanges.map(\.timeRangeValue).first { $0.containsTime(now) }
        let seconds = range.map { ($0.end - now).seconds } ?? 0
        return seconds.isFinite ? seconds : 0
    }

    private func record(_ what: StaticString, at: Date = Date(), _ details: LogDetails = [:]) {
        var all: LogDetails = [:]
        // The log names the episode that was loaded then. This is where the one loaded now is.
        if let loaded, at >= loaded.since { all.add("t", .seconds(position)) }
        log.record(what, at: at, all + details)
    }
}
