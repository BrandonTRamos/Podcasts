import Foundation

extension QueuePlayer {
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
}

/// Pauses for an interruption or a lost output, and carries on after one if iOS says to. It has the phone's audio
/// session, and takes it as the listener plays.
///
/// `AudioSession` passes on what iOS says, and `Interruptions` decides what is made of it, where that is unit tested.
/// `QueuePlayer` has the rest: whether the episode is wanted, and stopping and starting it. What this needs to know
/// of that, or has done, goes through `Owner`. Nothing here waits for JavaScript.
@MainActor
final class PlaybackInterruptions {
    struct Owner {
        /// It is to play, whether or not it can yet.
        let isWanted: @MainActor () -> Bool
        /// Pauses it, and calls off anything that would have started it again.
        let halt: @MainActor (_ what: StaticString, _ at: Date) -> Void
        /// Plays it on from where it is. The session is active, and nothing is against it.
        let start: @MainActor () -> Void
        let askForBackgroundTime: @MainActor () -> Void
        /// iOS refused it the audio.
        let onRefused: @MainActor (Failure) -> Void
        /// What it had to play audio with can't be used again.
        let onPlayerLost: @MainActor () -> Void
        /// Something here has changed, and it wasn't halted or started for it.
        let onChange: @MainActor (_ at: Date) -> Void
        /// Writes a line in the playback log, with where the episode is.
        let record: @MainActor (_ what: StaticString, _ at: Date, _ details: LogDetails) -> Void
    }

    private let owner: Owner
    private(set) lazy var session: AudioSession = AudioSession(
        record: { [weak self] what, at, details in
            guard let self else { return }
            self.owner.record(what, at, details + self.session.details)
        },
        tell: { [weak self] event, at in self?.heard(event, at: at) }
    )
    private var interruptions = Interruptions()

    init(owner: Owner) {
        self.owner = owner
    }

    func setUpSession() {
        do {
            try session.setUp()
        } catch {
            owner.record("session not set up", Date(), ["error": .failure(Failure(error))])
        }
    }

    // MARK: - What the player asks, and says

    /// The older notification has come, and iOS 27's recommendation is waited for.
    var isWaiting: Bool { interruptions.isWaiting }

    /// The listener has asked it to play. Returns whether iOS lets it have the audio.
    func listenerPlays() -> Bool {
        // Whatever iOS has or hasn't said of an interruption: the listener can always try.
        let isActive = activate()
        let isOnPhone = session.isOnPhone
        guard isActive else {
            interruptions.listenerRefused(isOnPhone: isOnPhone, at: Date())
            return false
        }
        interruptions.listenerPlayed(isOnPhone: isOnPhone)
        return true
    }

    func listenerPaused() {
        interruptions.listenerPaused()
    }

    /// Whether it can start where the sound would now go. If not, its output is lost, and this halts it.
    func mayStart() -> Bool {
        guard interruptions.mayStart(isOnPhone: session.isOnPhone) else {
            outputLost(at: Date())
            return false
        }
        return true
    }

    /// The player has paused, with nobody here asking it to.
    func pausedItself(at: Date) {
        interruptions.pausedItself(at: at)
    }

    /// Nothing that is open is to start anything later (`Interruptions.forget`).
    func forget() {
        interruptions.forget()
    }

    /// Something else has the audio. iOS may have paused the player already, or be about to.
    func interrupted(isClear: Bool, at: Date) {
        let isNew = interruptions.began(wasPlaying: owner.isWanted(), isClear: isClear, at: at)
        owner.record("interrupted", at, [
            "number": .whole(interruptions.number), "new": .flag(isNew),
            "carry-on": interruptions.whyNot.map { LogValue.word($0.word) } ?? "if-iOS-says"
        ])
        owner.halt("interruption", at)
    }

    // MARK: - What iOS says

    private func activate() -> Bool {
        do {
            try session.activate()
            owner.record("session activated", Date(), [:])
            return true
        } catch {
            owner.onRefused(Failure(error))
            owner.record("session not activated", Date(), ["error": .failure(Failure(error))])
            return false
        }
    }

    private func heard(_ event: QueuePlayer.SessionEvent, at: Date) {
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
                isPlaying: owner.isWanted()
            )
            if isLost { outputLost(at: at) }
        case .mediaServicesLost:
            interruptions.forget()
            owner.halt("media-services", at)
        case .mediaServicesReset:
            makePlayerAgain(at: at)
        }
    }

    /// Does what was made of iOS saying that an interruption is over.
    private func follow(_ answer: Interruptions.Answer, at: Date) {
        switch answer {
        case .carryOn:
            carryOn(at: at)
        case .wait(let number):
            // A paused app can be suspended at any time.
            owner.askForBackgroundTime()
            let work = DispatchWorkItem { [weak self] in
                MainActor.assumeIsolated { if let self { self.waited(number) } }
            }
            DispatchQueue.main.asyncAfter(deadline: .now() + Interruptions.olderWait, execute: work)
        case .stay(let whyNot):
            owner.record("not carrying on", at, [
                "number": .whole(interruptions.number), "why": .word(whyNot.word)
            ])
            owner.onChange(Date())
        }
    }

    private func waited(_ number: Int) {
        let now = Date()
        if let answer = interruptions.waited(number, at: now) { follow(answer, at: now) }
    }

    /// Plays on after an interruption, as iOS said to, and without moving, so that nothing rewinds. If iOS refuses
    /// the audio, it stays paused, and isn't tried again until iOS says something more.
    private func carryOn(at: Date) {
        // Before anything that takes time.
        owner.askForBackgroundTime()
        owner.record("carrying on", at, [
            "number": .whole(interruptions.number),
            "after": interruptions.since.map { LogValue.seconds(at.timeIntervalSince($0)) } ?? "unknown"
        ])
        guard activate() else {
            owner.onChange(Date())
            return
        }
        // Only now that the session is active is it known where the sound would go.
        let isOnPhone = session.isOnPhone
        guard interruptions.mayStart(isOnPhone: isOnPhone) else {
            outputLost(at: Date())
            return
        }
        interruptions.carriedOn(isOnPhone: isOnPhone)
        owner.start()
    }

    /// Headphones were unplugged, say, or Bluetooth was lost. Only the listener plays it after this.
    private func outputLost(at: Date) {
        interruptions.outputLost()
        owner.record("output lost", at, session.details)
        owner.halt("output-lost", at)
    }

    /// iOS restarted what plays audio, so the player it had can't be used again. Apple says not to play until the
    /// listener asks. The file is loaded afresh then, where it was.
    private func makePlayerAgain(at: Date) {
        interruptions.forget()
        owner.halt("media-services", at)
        owner.onPlayerLost()
        setUpSession()
        owner.onChange(at)
    }
}
