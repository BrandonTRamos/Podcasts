import AVFoundation
import MediaPlayer
import UIKit

/// Plays a queue of audio, remote or stored on the phone, with Apple's queue
/// player. It moves on to the next item by itself, and never waits for
/// JavaScript. It looks after the audio session and the lock screen, and
/// records everything that happens.
@MainActor
final class QueuePlayer {
    struct Item {
        let id: String
        /// An `https` or a `file` URL.
        let url: URL
        let title: String
    }

    static let speeds: ClosedRange<Float> = 0.5...3

    /// How often to record what is playing (`TICK_MS` in `report.ts` says the same).
    private static let tickSeconds = 10

    private let player = AVQueuePlayer()
    private let records: AudioRecords
    private var queue: [(item: Item, playerItem: AVPlayerItem)] = []
    private var speed: Float = 1
    private var lastError: String?
    private var lastStatus = AVPlayer.TimeControlStatus.paused
    private var playerObservations: [NSKeyValueObservation] = []
    private var itemObservations: [NSKeyValueObservation] = []
    private var observers: [NSObjectProtocol] = []
    private var ticks: DispatchSourceTimer?
    private var backgroundTime = UIBackgroundTaskIdentifier.invalid

    init(records: AudioRecords) {
        self.records = records
        setUpSession()
        observePlayer()
        observeItems()
        observeSession()
        addRemoteCommands()
        startTicks()
    }

    // MARK: - Controls. `source` is who asked: the app, or a remote control such as the lock screen.

    /// Replaces the queue, and waits to be told to play.
    func setQueue(_ items: [Item]) {
        player.pause()
        player.removeAllItems()
        lastError = nil
        queue = items.map { item in
            let playerItem = AVPlayerItem(url: item.url)
            // Keeps speech clear and at its own pitch, at any speed the app offers.
            playerItem.audioTimePitchAlgorithm = .timeDomain
            return (item, playerItem)
        }
        itemObservations = queue.map { _, playerItem in
            playerItem.observe(\.status) { [weak self] playerItem, _ in
                let at = Date()
                DispatchQueue.main.async { self?.itemStatusChanged(playerItem, at: at) }
            }
        }
        for entry in queue where player.canInsert(entry.playerItem, after: nil) {
            player.insert(entry.playerItem, after: nil)
        }
        record("queue", ["items": queue.map { "\($0.item.id): \($0.item.url.isFileURL ? "stored" : "remote")" }])
        showNowPlaying()
    }

    func play(by source: String) {
        record("play", ["by": source])
        guard current != nil else { return }
        do {
            try AVAudioSession.sharedInstance().setActive(true)
            record("session activated")
        } catch {
            failed("session not activated", error)
            return
        }
        player.defaultRate = speed
        player.play()
        // Now, and not when told of it: the app may be suspended before then.
        statusChanged(at: Date())
    }

    func pause(by source: String) {
        record("pause", ["by": source])
        player.pause()
        statusChanged(at: Date())
    }

    func setSpeed(_ wanted: Float) {
        speed = min(max(wanted, Self.speeds.lowerBound), Self.speeds.upperBound)
        player.defaultRate = speed
        if player.timeControlStatus != .paused { player.rate = speed }
        record("speed", ["speed": rounded(speed)])
        showNowPlaying()
    }

    func seek(to seconds: Double) async {
        record("seek", ["to": rounded(seconds)])
        let finished = await player.seek(to: CMTime(seconds: seconds, preferredTimescale: 1000))
        record("seeked", ["finished": finished])
        showNowPlaying()
    }

    /// The player's state, as JavaScript is given it and as it goes in each record about the player.
    var state: [String: Any] {
        var state: [String: Any] = ["status": player.timeControlStatus.name, "rate": rounded(player.rate)]
        if let reason = player.reasonForWaitingToPlay { state["reason"] = reason.rawValue }
        if let current {
            state["item"] = current.item.id
            state["title"] = current.item.title
            state["position"] = rounded(position)
            let duration = current.playerItem.duration.seconds
            if duration.isFinite { state["duration"] = rounded(duration) }
            state["buffered"] = rounded(buffered(current.playerItem))
        }
        if let lastError { state["error"] = lastError }
        return state
    }

    // MARK: - What the player reports

    private func observePlayer() {
        playerObservations = [
            player.observe(\.timeControlStatus) { [weak self] _, _ in
                let at = Date()
                DispatchQueue.main.async { self?.statusChanged(at: at) }
            },
            player.observe(\.currentItem, options: [.old]) { [weak self] _, change in
                let at = Date()
                let old = change.oldValue ?? nil
                DispatchQueue.main.async { self?.currentItemChanged(from: old, at: at) }
            },
            player.observe(\.status) { [weak self] player, _ in
                let error = player.error
                DispatchQueue.main.async { if let error { self?.failed("player failed", error) } }
            }
        ]
        observe(AVPlayer.rateDidChangeNotification, of: player) { player, notification, at in
            let reason = notification.userInfo?[AVPlayer.rateDidChangeReasonKey] as? String
            player.record("rate", at: at, ["why": reason ?? ""])
        }
    }

    private func statusChanged(at: Date) {
        let status = player.timeControlStatus
        guard status != lastStatus else { return }
        lastStatus = status
        // Before the app can be suspended.
        if status == .waitingToPlayAtSpecifiedRate, current != nil { askForBackgroundTime() }
        record("status", at: at)
        if status != .waitingToPlayAtSpecifiedRate { endBackgroundTime() }
        showNowPlaying()
    }

    private func currentItemChanged(from old: AVPlayerItem?, at: Date) {
        record("item", at: at, ["from": id(of: old) ?? ""])
        // The queue has run out. Otherwise the player waits for another item.
        if player.currentItem == nil { player.pause() }
        showNowPlaying()
    }

    private func itemStatusChanged(_ playerItem: AVPlayerItem, at: Date) {
        guard let id = id(of: playerItem) else { return }
        switch playerItem.status {
        case .readyToPlay:
            // Without these, Apple promises only 1x to 2x.
            record("ready", at: at, [
                "ready": id, "above2x": playerItem.canPlayFastForward, "below1x": playerItem.canPlaySlowForward
            ])
            showNowPlaying()
        case .failed:
            failed("item failed", playerItem.error, at: at, ["failed": id])
        default:
            break
        }
    }

    private func observeItems() {
        observe(AVPlayerItem.didPlayToEndTimeNotification) { player, notification, at in
            guard let id = player.id(of: notification.object) else { return }
            player.record("ended", at: at, ["ended": id])
        }
        observe(AVPlayerItem.failedToPlayToEndTimeNotification) { player, notification, at in
            guard let id = player.id(of: notification.object) else { return }
            let error = notification.userInfo?[AVPlayerItemFailedToPlayToEndTimeErrorKey] as? Error
            player.failed("did not play to the end", error, at: at, ["failed": id])
        }
        observe(AVPlayerItem.playbackStalledNotification) { player, notification, at in
            guard let id = player.id(of: notification.object) else { return }
            player.record("stalled", at: at, ["stalled": id])
        }
        observe(AVPlayerItem.newErrorLogEntryNotification) { player, notification, at in
            guard let playerItem = notification.object as? AVPlayerItem, let id = player.id(of: playerItem) else { return }
            playerItem.fetchErrorLog { [weak player] log in
                guard let entry = log?.events.last else { return }
                let error = "\(entry.errorDomain) \(entry.errorStatusCode) \(entry.errorComment ?? "")"
                DispatchQueue.main.async { player?.record("network error", at: at, ["of": id, "error": error]) }
            }
        }
    }

    private func startTicks() {
        let timer = DispatchSource.makeTimerSource(queue: .main)
        timer.schedule(deadline: .now() + .seconds(Self.tickSeconds), repeating: .seconds(Self.tickSeconds))
        timer.setEventHandler { [weak self] in
            MainActor.assumeIsolated {
                guard let self, self.player.timeControlStatus != .paused else { return }
                self.record("tick")
            }
        }
        timer.resume()
        ticks = timer
    }

    // MARK: - The audio session

    /// Spoken audio, not mixed with other apps' audio, whatever the silent switch says.
    private func setUpSession() {
        do {
            try AVAudioSession.sharedInstance().setCategory(.playback, mode: .spokenAudio, options: [])
        } catch {
            failed("session not set up", error)
        }
    }

    private func observeSession() {
        // From iOS 27 the next three take the place of the one after them. All
        // are recorded, as a simulator sent none of the three when the session
        // was activated, and what a phone sends is not known yet.
        observe(AVAudioSession.didBecomeActiveNotification) { player, _, at in
            player.record("session active", at: at)
        }
        observe(AVAudioSession.didBecomeInactiveNotification) { player, notification, at in
            let context = notification.userInfo?[AVAudioSession.deactivationContextKey]
                as? AVAudioSession.DeactivationContext
            var details: [String: Any] = ["by": context.map { $0.source == .app ? "app" : "iOS" } ?? "unknown"]
            if let reason = context?.interruptionContext?.reason { details["why"] = reason.rawValue }
            player.record("session inactive", at: at, details)
        }
        observe(AVAudioSession.resumptionRecommendationNotification) { player, notification, at in
            let context = notification.userInfo?[AVAudioSession.resumptionContextKey]
                as? AVAudioSession.ResumptionContext
            player.record("iOS on resuming", at: at, ["shouldResume": context?.recommendation == .shouldResume])
        }
        observe(AVAudioSession.interruptionNotification) { player, notification, at in
            let info = notification.userInfo
            player.record("interruption", at: at, [
                // 1 is beginning, and 0 is ending.
                "type": info?[AVAudioSessionInterruptionTypeKey] as? UInt ?? 0,
                // 1 is that playback should resume.
                "options": info?[AVAudioSessionInterruptionOptionKey] as? UInt ?? 0
            ])
        }
        observe(AVAudioSession.routeChangeNotification) { player, notification, at in
            let reason = notification.userInfo?[AVAudioSessionRouteChangeReasonKey] as? UInt
            player.record("output changed", at: at, ["why": reason ?? 0])
        }
        // Nothing here starts the player again after these: that is for the real player.
        observe(AVAudioSession.mediaServicesWereLostNotification) { player, _, at in
            player.record("media services lost", at: at, ["error": "iOS's media services stopped"])
        }
        observe(AVAudioSession.mediaServicesWereResetNotification) { player, _, at in
            player.record("media services reset", at: at, ["error": "iOS's media services started again"])
        }
    }

    // MARK: - Time to start in the background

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

    // MARK: - The lock screen

    private func showNowPlaying() {
        guard let current else {
            MPNowPlayingInfoCenter.default().nowPlayingInfo = nil
            return
        }
        var info: [String: Any] = [
            MPNowPlayingInfoPropertyMediaType: MPNowPlayingInfoMediaType.audio.rawValue,
            MPMediaItemPropertyTitle: current.item.title,
            MPNowPlayingInfoPropertyElapsedPlaybackTime: position,
            MPNowPlayingInfoPropertyDefaultPlaybackRate: Double(speed),
            MPNowPlayingInfoPropertyPlaybackRate: player.timeControlStatus == .playing ? Double(player.rate) : 0
        ]
        let duration = current.playerItem.duration.seconds
        if duration.isFinite { info[MPMediaItemPropertyPlaybackDuration] = duration }
        MPNowPlayingInfoCenter.default().nowPlayingInfo = info
    }

    private func addRemoteCommands() {
        let commands = MPRemoteCommandCenter.shared()
        add(commands.playCommand) { $0.play(by: "remote") }
        add(commands.pauseCommand) { $0.pause(by: "remote") }
        add(commands.togglePlayPauseCommand) { player in
            if player.player.timeControlStatus == .paused { player.play(by: "remote") } else { player.pause(by: "remote") }
        }
    }

    private func add(_ command: MPRemoteCommand, _ handler: @escaping @MainActor (QueuePlayer) -> Void) {
        command.addTarget { [weak self] _ in
            DispatchQueue.main.async { if let self { handler(self) } }
            return .success
        }
    }

    // MARK: - Helpers

    private var current: (item: Item, playerItem: AVPlayerItem)? {
        queue.first { $0.playerItem === player.currentItem }
    }

    private func id(of playerItem: Any?) -> String? {
        queue.first { $0.playerItem === playerItem as AnyObject? }?.item.id
    }

    private var position: Double {
        let seconds = player.currentTime().seconds
        return seconds.isFinite ? seconds : 0
    }

    /// How many seconds are loaded past the position.
    private func buffered(_ playerItem: AVPlayerItem) -> Double {
        let now = player.currentTime()
        let range = playerItem.loadedTimeRanges.map(\.timeRangeValue).first { $0.containsTime(now) }
        let seconds = range.map { ($0.end - now).seconds } ?? 0
        return seconds.isFinite ? seconds : 0
    }

    private func record(_ what: String, at: Date = Date(), _ details: [String: Any] = [:]) {
        let session = AVAudioSession.sharedInstance()
        var record = state
        record["title"] = nil
        record["error"] = nil
        record["app"] = UIApplication.shared.applicationState.name
        record["locked"] = !UIApplication.shared.isProtectedDataAvailable
        record["output"] = session.currentRoute.outputs.map(\.portType.rawValue).joined(separator: "+")
        record["volume"] = rounded(session.outputVolume)
        records.write(what, at: at, record.merging(details) { _, detail in detail })
    }

    private func failed(_ what: String, _ error: Error?, at: Date = Date(), _ details: [String: Any] = [:]) {
        let text = error.map { String(describing: $0) } ?? "No reason given"
        lastError = "\(what): \(error?.localizedDescription ?? text)"
        record(what, at: at, details.merging(["error": text]) { _, error in error })
    }

    /// Calls `handle` on the main queue, with when the notification was posted.
    private func observe(
        _ name: Notification.Name, of object: Any? = nil,
        _ handle: @escaping @MainActor (QueuePlayer, Notification, Date) -> Void
    ) {
        observers.append(
            NotificationCenter.default.addObserver(forName: name, object: object, queue: nil) { [weak self] notification in
                let at = Date()
                DispatchQueue.main.async { if let self { handle(self, notification, at) } }
            }
        )
    }
}

/// To two decimal places, and written that way in JSON. Zero for what JSON can't hold.
private func rounded(_ value: some BinaryFloatingPoint & CVarArg) -> NSDecimalNumber {
    value.isFinite ? NSDecimalNumber(string: String(format: "%.2f", Double(value))) : .zero
}

private extension AVPlayer.TimeControlStatus {
    var name: String {
        switch self {
        case .paused: "paused"
        case .waitingToPlayAtSpecifiedRate: "waiting"
        case .playing: "playing"
        @unknown default: "unknown"
        }
    }
}
