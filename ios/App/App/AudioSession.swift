import AVFoundation

/// The app's use of the phone's audio: what it is for, and what iOS says
/// about it. So far, what iOS says only gets a line in the playback log (ticket 08).
@MainActor
final class AudioSession {
    typealias Record = @MainActor (_ what: StaticString, _ at: Date, _ details: LogDetails) -> Void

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

    /// Where its sound goes, and how loud.
    var details: LogDetails {
        let session = AVAudioSession.sharedInstance()
        return [
            "output": .name(session.currentRoute.outputs.map(\.portType.rawValue).joined(separator: "+")),
            "volume": .number(Double(session.outputVolume))
        ]
    }

    private func observe() {
        // From iOS 27 the next three take the place of the one after them. The
        // owner's iPhone sends the first a few milliseconds after `setActive(true)`,
        // unless the session was probably active already. The simulator never
        // did. What the other two send on a phone is not known yet: there has
        // been no interruption (docs/iphone/native-audio.md). So all four have lines.
        observers.observe(AVAudioSession.didBecomeActiveNotification) { [record] _, at in
            record("session active", at, [:])
        }
        observers.observe(AVAudioSession.didBecomeInactiveNotification) { [record] notification, at in
            let context = notification.userInfo?[AVAudioSession.deactivationContextKey]
                as? AVAudioSession.DeactivationContext
            let by: LogValue = context == nil ? "unknown" : context?.source == .app ? "app" : "iOS"
            var details: LogDetails = ["by": by]
            if let reason = context?.interruptionContext?.reason {
                details.add("why", .whole(Int(clamping: reason.rawValue)))
            }
            record("session inactive", at, details)
        }
        observers.observe(AVAudioSession.resumptionRecommendationNotification) { [record] notification, at in
            let context = notification.userInfo?[AVAudioSession.resumptionContextKey]
                as? AVAudioSession.ResumptionContext
            record("iOS on resuming", at, ["shouldResume": .flag(context?.recommendation == .shouldResume)])
        }
        observers.observe(AVAudioSession.interruptionNotification) { [record] notification, at in
            var details: LogDetails = [:]
            // 1 is beginning, and 0 is ending.
            if let type = notification.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt {
                details.add("type", .whole(Int(clamping: type)))
            }
            // 1 is that playback should resume.
            if let options = notification.userInfo?[AVAudioSessionInterruptionOptionKey] as? UInt {
                details.add("options", .whole(Int(clamping: options)))
            }
            record("interruption", at, details)
        }
        observers.observe(AVAudioSession.routeChangeNotification) { [record] notification, at in
            let reason = notification.userInfo?[AVAudioSessionRouteChangeReasonKey] as? UInt
            record("output changed", at, ["why": .whole(Int(clamping: reason ?? 0))])
        }
        // Nothing here starts the player again after these.
        observers.observe(AVAudioSession.mediaServicesWereLostNotification) { [record] _, at in
            record("media services lost", at, [:])
        }
        observers.observe(AVAudioSession.mediaServicesWereResetNotification) { [record] _, at in
            record("media services reset", at, [:])
        }
    }
}
