import AVFoundation

/// The app's use of the phone's audio: what it is for, and what iOS says
/// about it. Each thing that iOS says gets a line in the playback log, and is
/// passed on in plain terms. `Interruptions` decides what is done about it.
@MainActor
final class AudioSession {
    typealias Record = @MainActor (_ what: StaticString, _ at: Date, _ details: LogDetails) -> Void

    enum Event {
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

    private let record: Record
    private let tell: @MainActor (_ event: Event, _ at: Date) -> Void
    private let observers = Observers()

    /// `tell` is called after each line is written.
    init(record: @escaping Record, tell: @escaping @MainActor (_ event: Event, _ at: Date) -> Void) {
        self.record = record
        self.tell = tell
        observeInterruptions()
        observeOlderInterruptions()
        observeTheRest()
    }

    /// Spoken audio, not mixed with other apps' audio, whatever the silent switch says. Spoken audio pauses for
    /// another app's spoken directions, and isn't turned down under them.
    func setUp() throws {
        try AVAudioSession.sharedInstance().setCategory(.playback, mode: .spokenAudio, options: [])
    }

    /// Takes the phone's audio from other apps. To be done as the listener asks to play, as iOS may refuse it later.
    /// It is never given up: the lock screen's controls could go with it.
    func activate() throws {
        let session = AVAudioSession.sharedInstance()
        // Setting it up at launch can fail, and nothing else here says what the audio is for.
        if session.category != .playback || session.mode != .spokenAudio
            || session.categoryOptions.contains(.mixWithOthers) {
            record("session set up again", Date(), [
                "category": .name(session.category.rawValue), "mode": .name(session.mode.rawValue),
                "options": .whole(Int(clamping: session.categoryOptions.rawValue))
            ])
            try setUp()
        }
        try session.setActive(true)
    }

    /// Where its sound goes, and how loud.
    var details: LogDetails {
        let session = AVAudioSession.sharedInstance()
        return [
            "output": Self.name(session.currentRoute),
            "volume": .number(Double(session.outputVolume))
        ]
    }

    /// Its sound goes to the phone's own speaker, or nowhere.
    var isOnPhone: Bool { Self.isOnPhone(AVAudioSession.sharedInstance().currentRoute) }

    private nonisolated static func isOnPhone(_ route: AVAudioSessionRouteDescription) -> Bool {
        route.outputs.isEmpty || route.outputs.contains {
            $0.portType == .builtInSpeaker || $0.portType == .builtInReceiver
        }
    }

    /// The kinds of its outputs, and never their own names.
    private nonisolated static func name(_ route: AVAudioSessionRouteDescription) -> LogValue {
        route.outputs.isEmpty ? "none" : .name(route.outputs.map(\.portType.rawValue).joined(separator: "+"))
    }

    // iOS 27's three notifications take the place of the older one, but may not be all that comes. The owner's
    // iPhone sends "active" a few milliseconds after `setActive(true)`, unless the session was probably active
    // already. What a phone sends for a real interruption isn't known (docs/iphone/native-audio.md). So all four are
    // followed, and a line is written for each.
    //
    // Apple says that these come on the main queue, and the change of output on another.

    private func observeInterruptions() {
        // No reason to play: it only says that the session is active.
        observers.observe(AVAudioSession.didBecomeActiveNotification, atOnce: true) { [record] _, at in
            record("session active", at, [:])
        }
        observers.observe(AVAudioSession.didBecomeInactiveNotification, atOnce: true) { [weak self] notification, at in
            let context = notification.userInfo?[AVAudioSession.deactivationContextKey]
                as? AVAudioSession.DeactivationContext
            // Missing for some, even if iOS did it: Apple's pages disagree about which.
            let reason = context?.interruptionContext?.reason
            let by: LogValue
            switch context?.source {
            case .app: by = "app"
            case .system: by = "iOS"
            default: by = "unknown"
            }
            var details: LogDetails = ["by": by]
            if let reason { details.add("why", .whole(Int(clamping: reason.rawValue))) }
            self?.record("session inactive", at, details)
            // Our own doing, which is no interruption. Nothing here does it.
            guard context?.source != .app else { return }
            self?.began(for: reason?.rawValue, isClear: context?.source == .system, at: at)
        }
        observers.observe(AVAudioSession.resumptionRecommendationNotification, atOnce: true) {
            [weak self] notification, at in
            let context = notification.userInfo?[AVAudioSession.resumptionContextKey]
                as? AVAudioSession.ResumptionContext
            let says: LogValue
            switch context?.recommendation {
            case .shouldResume: says = "resume"
            case .shouldNotResume: says = "stay-paused"
            default: says = "unknown"
            }
            self?.record("iOS on resuming", at, ["says": says])
            self?.tell(.resumeRecommended(context?.recommendation == .shouldResume), at)
        }
    }

    private func observeOlderInterruptions() {
        observers.observe(AVAudioSession.interruptionNotification, atOnce: true) { [weak self] notification, at in
            // By their numbers, as iOS 27 deprecates their names. 1 is beginning, and 0 is ending.
            let type = notification.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt
            // 1 is that playback should resume.
            let options = notification.userInfo?[AVAudioSessionInterruptionOptionKey] as? UInt
            let reason = notification.userInfo?[AVAudioSessionInterruptionReasonKey] as? UInt
            var details: LogDetails = [:]
            if let type { details.add("type", .whole(Int(clamping: type))) }
            if let options { details.add("options", .whole(Int(clamping: options))) }
            if let reason { details.add("why", .whole(Int(clamping: reason))) }
            self?.record("interruption", at, details)
            if type == 0 {
                self?.tell(.olderEnded(shouldResume: (options ?? 0) & 1 != 0), at)
            } else {
                self?.began(for: reason, isClear: type == 1, at: at)
            }
        }
    }

    private func began(for reason: UInt?, isClear: Bool, at: Date) {
        // `appWasSuspended`, which is deprecated. iOS had suspended the app, so nothing was playing, and says so only
        // now that it runs again. That can be just after the listener pressed play, which this isn't to undo.
        if reason == 1 { return }
        if reason == AVAudioSession.InterruptionReason.routeDisconnected.rawValue {
            tell(.outputDisconnected, at)
        } else {
            tell(.interrupted(isClear: isClear), at)
        }
    }

    private func observeTheRest() {
        observers.observe(AVAudioSession.routeChangeNotification, atOnce: true) { [weak self] notification, at in
            let reason = notification.userInfo?[AVAudioSessionRouteChangeReasonKey] as? UInt
            let before = notification.userInfo?[AVAudioSessionRouteChangePreviousRouteKey]
                as? AVAudioSessionRouteDescription
            self?.record("output changed", at, [
                "why": reason.map { LogValue.whole(Int(clamping: $0)) } ?? "unknown",
                "before": before.map { Self.name($0) } ?? "unknown"
            ])
            self?.tell(.outputChanged(
                isOldGone: reason == AVAudioSession.RouteChangeReason.oldDeviceUnavailable.rawValue,
                wasOnPhone: before.map { Self.isOnPhone($0) }
            ), at)
        }
        // Everything that plays audio has to be made again after these.
        observers.observe(AVAudioSession.mediaServicesWereLostNotification, atOnce: true) { [weak self] _, at in
            self?.record("media services lost", at, [:])
            self?.tell(.mediaServicesLost, at)
        }
        observers.observe(AVAudioSession.mediaServicesWereResetNotification, atOnce: true) { [weak self] _, at in
            self?.record("media services reset", at, [:])
            self?.tell(.mediaServicesReset, at)
        }
    }
}
