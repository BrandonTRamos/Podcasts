import AVFoundation

/// The app's use of the phone's audio: what it is for, and what iOS says
/// about it. So far, what iOS says is only recorded (ticket 08).
@MainActor
final class AudioSession {
    typealias Record = @MainActor (_ what: String, _ at: Date, _ details: [String: Any]) -> Void

    private let record: Record
    private let observers = Observers()

    init(record: @escaping Record) {
        self.record = record
        observe()
    }

    /// Spoken audio, not mixed with other apps' audio, whatever the silent switch says.
    func setUp() throws {
        try AVAudioSession.sharedInstance().setCategory(.playback, mode: .spokenAudio, options: [])
    }

    /// Takes the phone's audio from other apps. To be done as the listener asks to play, as iOS may refuse it later.
    func activate() throws {
        try AVAudioSession.sharedInstance().setActive(true)
    }

    /// What each record says of it.
    var details: [String: Any] {
        let session = AVAudioSession.sharedInstance()
        return [
            "output": session.currentRoute.outputs.map(\.portType.rawValue).joined(separator: "+"),
            "volume": rounded(session.outputVolume)
        ]
    }

    private func observe() {
        // From iOS 27 the next three take the place of the one after them. The
        // owner's iPhone sends the first a few milliseconds after `setActive(true)`,
        // unless the session was probably active already. The simulator never
        // did. What the other two send on a phone is not known yet: there has
        // been no interruption (docs/iphone/native-audio.md). So all four are recorded.
        observers.observe(AVAudioSession.didBecomeActiveNotification) { [record] _, at in
            record("session active", at, [:])
        }
        observers.observe(AVAudioSession.didBecomeInactiveNotification) { [record] notification, at in
            let context = notification.userInfo?[AVAudioSession.deactivationContextKey]
                as? AVAudioSession.DeactivationContext
            var details: [String: Any] = ["by": context.map { $0.source == .app ? "app" : "iOS" } ?? "unknown"]
            if let reason = context?.interruptionContext?.reason { details["why"] = reason.rawValue }
            record("session inactive", at, details)
        }
        observers.observe(AVAudioSession.resumptionRecommendationNotification) { [record] notification, at in
            let context = notification.userInfo?[AVAudioSession.resumptionContextKey]
                as? AVAudioSession.ResumptionContext
            record("iOS on resuming", at, ["shouldResume": context?.recommendation == .shouldResume])
        }
        observers.observe(AVAudioSession.interruptionNotification) { [record] notification, at in
            let info = notification.userInfo
            record("interruption", at, [
                // 1 is beginning, and 0 is ending.
                "type": info?[AVAudioSessionInterruptionTypeKey] as? UInt ?? 0,
                // 1 is that playback should resume.
                "options": info?[AVAudioSessionInterruptionOptionKey] as? UInt ?? 0
            ])
        }
        observers.observe(AVAudioSession.routeChangeNotification) { [record] notification, at in
            let reason = notification.userInfo?[AVAudioSessionRouteChangeReasonKey] as? UInt
            record("output changed", at, ["why": reason ?? 0])
        }
        // Nothing here starts the player again after these.
        observers.observe(AVAudioSession.mediaServicesWereLostNotification) { [record] _, at in
            record("media services lost", at, ["error": "iOS's media services stopped"])
        }
        observers.observe(AVAudioSession.mediaServicesWereResetNotification) { [record] _, at in
            record("media services reset", at, ["error": "iOS's media services started again"])
        }
    }
}
