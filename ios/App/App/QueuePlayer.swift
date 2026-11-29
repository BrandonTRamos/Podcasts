import AVFoundation
import Network
import UIKit

/// Plays one episode at a time, streamed or stored on the phone, with Apple's
/// queue player, and writes what happens in the playback log. It never waits for
/// JavaScript: what must happen while the phone is locked happens here.
///
/// An episode stays loaded at its end. Native code doesn't have the upcoming
/// queue yet: JavaScript loads the next episode (ticket 10).
///
/// What can be told without Apple's audio classes is decided elsewhere, where
/// it is unit tested: where the episode is (`Place`), and what to do when its
/// file fails (`Recovery`, `Failure`), and which changes are worth a line in
/// the log (`PlaybackEvents`).
@MainActor
final class QueuePlayer {
    struct Item {
        let id: String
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
        let since: Date
        /// Its file, or nil while there is none: it has failed, and not been loaded afresh since.
        var file: AVPlayerItem?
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
        /// It has reached its end, and JavaScript has not dealt with that yet.
        var hasUnsavedEnd = false
        var hasFailed = false
        var place: Place
        var recovery = Recovery()
        var duration: Double?
        var savedPosition: Double
        var failure: Failure?
        /// The last that its line in the log gave.
        var networkError: String?
        /// When the player last paused with nobody here asking it to.
        var pausedItself: Date?
    }

    static let speeds: ClosedRange<Float> = 0.5...3

    /// How often to keep where it is while it plays, for the log to say if this run ends without a word.
    private static let tickSeconds = 10
    /// How often to look at the position while playing, in seconds of the episode.
    private static let positionSeconds = 0.5
    /// The player can say that it has paused just before it says that its file has failed. A pause this short a
    /// time before a failure, in seconds, was part of it: the episode is still wanted.
    private static let pauseBeforeFailure: TimeInterval = 1

    /// Called soon after the state changes, and as the position moves on, but never in the background: JavaScript
    /// is stopped there, and would be told of it all at once when the app comes back.
    var onChange: (@MainActor () -> Void)?

    private let player = AVQueuePlayer()
    private let log: PlaybackLog
    private let downloads: Downloader
    private let observers = Observers()
    private let network = NWPathMonitor()
    private lazy var session: AudioSession = AudioSession { [weak self] what, at, details in
        guard let self else { return }
        self.record(what, at: at, details + self.session.details)
    }
    private lazy var lockScreen = LockScreen(
        keptArtwork: { [weak self] address in self?.downloads.artwork(at: address) },
        use: { [weak self] control in self?.use(control) }
    )
    private var loaded: Loaded?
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
    /// Loads a failed file afresh when its wait runs out.
    private var retry: DispatchWorkItem?
    /// Loads a file afresh that has stopped for too long.
    private var stuck: DispatchWorkItem?
    private var willTellOfChange = false
    private var backgroundTime = UIBackgroundTaskIdentifier.invalid

    init(log: PlaybackLog, downloads: Downloader) {
        self.log = log
        self.downloads = downloads
        // Left loaded at its end, for JavaScript to see, and to be played again.
        player.actionAtItemEnd = .pause
        do {
            try session.setUp()
        } catch {
            record("session not set up", ["error": .failure(Failure(error))])
        }
        observePlayer()
        observeFiles()
        observeApp()
        observeNetwork()
        startTicks()
        lockScreen.setSkips(back: skips.back, forward: skips.forward)
        showOnLockScreen()
    }

    // MARK: - Controls. `source` is who asked: the app, or a remote control such as the lock screen.

    /// Loads the episode in place of whatever is loaded, at this position.
    func load(_ item: Item, at position: Double, play: Bool) {
        let place = position.isFinite ? max(position, 0) : 0
        // Where the one that this takes the place of had got to.
        if loaded != nil { record("replaced") }
        events.stopped()
        let now = Date()
        log.loaded(item.id, at: now)
        loaded = Loaded(
            item: item, since: now, source: EpisodeSource(stream: item.url), place: Place(at: place), savedPosition: place
        )
        record("loading", ["from": storedCopy == nil ? "stream" : "stored"])
        loadFile()
        if play { self.play(by: "app") }
        changed()
    }

    func play(by source: StaticString) {
        record("asked to play", ["by": .word(source)])
        guard loaded != nil else { return }
        // Before anything that takes time: played from the lock screen, the app may have been suspended until now.
        askForBackgroundTime()
        do {
            try session.activate()
            record("session activated")
        } catch {
            loaded?.failure = Failure(error)
            record("session not activated", ["error": .failure(Failure(error))])
            changed()
            return
        }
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
        if loaded?.isTold == false { changeToCopy() }
        putInPlace()
        startIfAble()
        lockScreen.fetchMissingArtwork()
        changed()
    }

    func pause(by source: StaticString) {
        record("asked to pause", ["by": .word(source)])
        guard loaded != nil, loaded?.hasFailed == false else { return }
        loaded?.isWanted = false
        // Asked for now, so a failure just after it is not one while it played.
        loaded?.pausedItself = nil
        cancelRetry()
        stopFile()
        changed()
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
        // By the listener's own intervals, whatever iOS offers, as on the web.
        case .skipBack:
            skip(by: -skips.back)
        case .skipForward:
            // At its end, there is nowhere further, and moving would lose that it has ended.
            if loaded?.isAtEnd == false { skip(by: skips.forward) }
        case .seek(let seconds):
            seek(to: NowPlaying.within(seconds, length: loaded?.duration))
        }
    }

    /// From where a move still being made is to end, so that quick presses add up. Only the file's own length
    /// bounds it, as the feed's can be wrong.
    private func skip(by seconds: Double) {
        seek(to: NowPlaying.within(position + seconds, length: loaded?.duration))
    }

    /// JavaScript says that the loaded episode's stored copy is here, or that it has none.
    func setCopy(_ copy: URL?) {
        loaded?.item.copy = copy
    }

    func setSpeed(_ wanted: Float) {
        guard wanted.isFinite else { return }
        speed = min(max(wanted, Self.speeds.lowerBound), Self.speeds.upperBound)
        player.defaultRate = speed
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

    func seek(to seconds: Double) {
        guard loaded != nil, seconds.isFinite else { return }
        events.moved()
        move(to: max(seconds, 0))
        changed()
    }

    func stop() {
        record("stopped")
        events.stopped()
        cancelRetry()
        removeFile()
        loaded = nil
        log.loaded(nil, at: Date())
        changed()
    }

    /// JavaScript has saved this position, and, with `ended`, has dealt with the end.
    func saved(_ position: Double, ended: Bool) {
        loaded?.savedPosition = position
        if ended { loaded?.hasUnsavedEnd = false }
    }

    /// The state as JavaScript is given it (`NativeAudioState` in `src/native/audio.ts`), but for its command.
    /// Positions are not rounded: JavaScript compares them with those it gave.
    var state: [String: Any] {
        guard let loaded else { return [:] }
        var state: [String: Any] = [
            "episode": loaded.item.episode,
            "status": status,
            "position": position,
            "ended": loaded.hasUnsavedEnd,
            "savedPosition": loaded.savedPosition
        ]
        if let duration = loaded.duration { state["duration"] = duration }
        if let failure = loaded.failure { state["error"] = failure.summary }
        return ["loaded": state]
    }

    private var status: String {
        guard let loaded else { return "paused" }
        if loaded.hasFailed { return "failed" }
        guard loaded.isWanted else { return "paused" }
        return loaded.isTold && player.timeControlStatus == .playing ? "playing" : "waiting"
    }

    private var position: Double {
        loaded?.place.position(player: player.currentTime().seconds) ?? 0
    }

    // MARK: - The file

    /// The episode's copy on the phone, if there is one now. JavaScript may not have run since it came, or went, so
    /// what JavaScript says is looked at only if native code knows of none.
    private var storedCopy: URL? {
        guard let item = loaded?.item else { return nil }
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
        let file = AVPlayerItem(url: url)
        // Keeps speech clear and at its own pitch, at any speed the app offers.
        file.audioTimePitchAlgorithm = .timeDomain
        // At the start, there is nowhere to move to first.
        let isInPlace = position == 0
        loaded?.file = file
        loaded?.isInPlace = isInPlace
        fileObservations = [
            file.observe(\.status) { [weak self] file, _ in
                let at = Date()
                DispatchQueue.main.async { self?.fileStatusChanged(file, at: at) }
            },
            file.observe(\.duration) { [weak self] file, _ in
                DispatchQueue.main.async { self?.durationChanged(file) }
            }
        ]
        player.insert(file, after: nil)
    }

    /// Stops the player and takes the file from it, keeping the place. Told of nothing more, it can't fail later.
    private func removeFile() {
        fileObservations = []
        loaded?.place.lostFile()
        loaded?.isTold = false
        loaded?.isInPlace = false
        loaded?.file = nil
        player.pause()
        player.removeAllItems()
    }

    /// Stops the player where it is, keeping the file.
    private func stopFile() {
        // First, so that the player pausing is known to have been asked for.
        loaded?.isTold = false
        player.pause()
        let seconds = player.currentTime().seconds
        loaded?.place.stay(at: seconds)
    }

    /// Starts the player if it is wanted and can start from the right place.
    private func startIfAble() {
        guard let loaded, loaded.isWanted, loaded.file != nil, loaded.isInPlace, !loaded.place.isMoving,
              !loaded.isTold else { return }
        self.loaded?.isTold = true
        player.defaultRate = speed
        player.play()
        // Now, and not when told of it: the app may be suspended before then.
        playerStatusChanged(at: Date())
    }

    /// Moves the episode here. A file not ready for that is moved once it is: asking it to move before then, and to
    /// say when it has, may end the app (docs/iphone/native-audio.md).
    private func move(to seconds: Double) {
        loaded?.isAtEnd = false
        loaded?.hasUnsavedEnd = false
        guard let move = loaded?.place.move(to: seconds) else { return }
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

    /// Moves a file that is ready to where the episode is, if it isn't there yet. A place past a shorter stored copy's
    /// end is kept as it is until it is played, as it is still the listener's place in the stream.
    private func putInPlace() {
        guard let loaded, let file = loaded.file, file.status == .readyToPlay, !loaded.isInPlace else { return }
        let place = position
        let fitting = loaded.source.place(place, length: file.duration.seconds)
        guard fitting != place else {
            move(to: place)
            return
        }
        guard loaded.isWanted else { return }
        record("past the stored copy's end, so moved back", ["to": .seconds(fitting)])
        events.moved()
        move(to: fitting)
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
        guard file === loaded?.file else { return }
        switch file.status {
        case .readyToPlay:
            loaded?.recovery.becameReady()
            loaded?.hasBeenReady = true
            // Without these, Apple promises only 1x to 2x.
            record("ready", at: at, [
                "above2x": .flag(file.canPlayFastForward), "below1x": .flag(file.canPlaySlowForward)
            ])
            durationChanged(file)
            putInPlace()
            changed()
        case .failed:
            fileFailed(file.error, at: at)
        default:
            break
        }
    }

    private func durationChanged(_ file: AVPlayerItem) {
        guard file === loaded?.file else { return }
        let duration = file.duration.seconds
        guard duration.isFinite, duration > 0, duration != loaded?.duration else { return }
        loaded?.duration = duration
        changed()
    }

    private func ended(_ file: AVPlayerItem, at: Date) {
        // Moved from its end meanwhile, it has not ended.
        guard file === loaded?.file, loaded?.place.isMoving == false else { return }
        record("ended", at: at)
        events.stopped()
        stopFile()
        loaded?.isWanted = false
        loaded?.isAtEnd = true
        loaded?.hasUnsavedEnd = true
        changed()
    }

    /// The file failed to load, or to play on.
    private func fileFailed(_ error: Error?, at: Date) {
        guard let loaded, !loaded.hasFailed else { return }
        let failure = Failure(error)
        // A host can send something that can't be played as a file. Its stream may still play.
        if !loaded.hasBeenReady, self.loaded?.source.neverBecameReady() == true {
            record("stored copy can't be played, so streaming", at: at, ["error": .failure(failure)])
            loadFile()
            startIfAble()
            changed()
            return
        }
        // With no network, that is why, whatever the error says.
        let isNetwork = failure.isNetwork || !isOnline
        let isWanted = loaded.isWanted
            || loaded.pausedItself.map { abs(at.timeIntervalSince($0)) < Self.pauseBeforeFailure } ?? false
        // This takes the file away, so that a second report of the same failure is not another one.
        removeFile()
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
        guard status == "waiting", retry == nil, let usual = loaded?.recovery.stuckWait else {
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
        if isOnline, status == "waiting", retry == nil {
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
        lockScreen.fetchMissingArtwork()
        if retry != nil { tryAgain() } else { watchForStuck(wait: Recovery.stuckWaitOnline) }
    }

    // MARK: - What the player reports

    private func observePlayer() {
        playerObservations = [
            player.observe(\.timeControlStatus) { [weak self] _, _ in
                let at = Date()
                DispatchQueue.main.async { self?.playerStatusChanged(at: at) }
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
        observers.observe(AVPlayer.rateDidChangeNotification, of: player) { [weak self] notification, at in
            let reason = notification.userInfo?[AVPlayer.rateDidChangeReasonKey] as? String
            // The app's own changes have lines already. Of the rest, this can be the only sign.
            guard let reason, reason != AVPlayer.RateDidChangeReason.setRateCalled.rawValue else { return }
            self?.record("rate changed", at: at, ["why": .name(reason)])
        }
        let interval = CMTime(seconds: Self.positionSeconds, preferredTimescale: 1000)
        positionObserver = player.addPeriodicTimeObserver(forInterval: interval, queue: .main) { [weak self] time in
            MainActor.assumeIsolated { self?.played(to: time.seconds) }
        }
    }

    private func playerStatusChanged(at: Date) {
        let status = player.timeControlStatus
        guard status != lastStatus else { return }
        lastStatus = status
        // Nobody here asked for this, as they would not have left it told to play: a call, say, or lost headphones.
        // A failed file can look the same at first (`pauseBeforeFailure`). The rate is looked at too, as `play()` sets
        // it at once, and the status may still be the one from before.
        if status == .paused, player.rate == 0, loaded?.isTold == true {
            loaded?.pausedItself = at
            loaded?.isWanted = false
            stopFile()
        }
        changed(at: at)
    }

    /// Writes a line if the episode now plays, or no longer does, and keeps what it is doing for the next launch.
    private func noteStatus(at date: Date) {
        // It can be told late of a change to the episode before. Its status is the loaded one's all the same.
        let at = max(date, loaded?.since ?? date)
        let status = PlaybackStatus(rawValue: status) ?? .paused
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
            record("paused", at: at, ["asked": .flag(loaded?.pausedItself == nil)])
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

    private func played(to seconds: Double) {
        guard status == "playing" else { return }
        loaded?.place.played(to: seconds)
        // Read first: the next line can't look at what it is changing.
        let position = position
        loaded?.recovery.played(to: position)
        let now = Date()
        record(events.played(to: position, at: now), at: now)
        if let nowPlaying { lockScreen.played(to: nowPlaying) }
        tellOfChange()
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

    // MARK: - The app

    private func observeApp() {
        // The phone sends one "active" as it is locked, so these two alone say whether the app has left.
        observers.observe(UIApplication.didEnterBackgroundNotification) { [weak self] _, _ in
            self?.isInBackground = true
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
        if status == "waiting", retry == nil, changeToCopy() { startIfAble() }
        noteStatus(at: at)
        // Before the app can be suspended.
        if status == "waiting" { askForBackgroundTime() } else { endBackgroundTime() }
        watchForStuck()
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
        lockScreen.show(nowPlaying, artwork: loaded?.item.artwork)
    }

    private var nowPlaying: NowPlaying? {
        guard let loaded else { return nil }
        return NowPlaying(
            title: loaded.item.title, podcast: loaded.item.podcast, position: position,
            fileDuration: loaded.duration, feedDuration: loaded.item.duration, speed: Double(speed),
            rate: status == "playing" ? Double(player.rate) : 0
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
