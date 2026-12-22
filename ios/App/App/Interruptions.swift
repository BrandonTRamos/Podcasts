import Foundation

/// Decides whether playback may carry on by itself after something else took
/// the phone's audio, or after its output changed. `PlaybackInterruptions` has
/// `QueuePlayer` do the pausing and the playing.
///
/// Pausing is always allowed. Carrying on by itself isn't, unless iOS says
/// to, it was playing when *this* interruption began, and nothing has been
/// said against it since. **Whatever isn't clear leaves it paused.** The
/// listener can play it at any time, whatever iOS has or hasn't said.
///
/// iOS 27 has new notifications, and may also send the older one that they
/// replace. Which of them come for a real call, alarm or Siri, and in what
/// order, isn't known. So any of them may be missing, come twice, or come in
/// another order. What rests on a guess is marked **provisional**: a check on
/// the phone is to settle it (docs/iphone/interruptions.md).
struct Interruptions {
    /// Why playback doesn't carry on by itself.
    enum WhyNot: Equatable {
        /// No interruption is open, so iOS's word is about nothing that is known of.
        case noInterruption
        /// It wasn't playing when the interruption began.
        case wasNotPlaying
        /// iOS didn't say clearly that it was an interruption.
        case unclear
        case outputLost
        case listenerPaused
        case iOSSaidNo
        /// The interruption ended, as far as the older notification says, and nothing said to carry on.
        case iOSDidNotSay
        /// The app was suspended during the wait after the older notification.
        case tooLate

        /// In the playback log.
        var word: StaticString {
            switch self {
            case .noInterruption: return "no-interruption"
            case .wasNotPlaying: return "was-not-playing"
            case .unclear: return "unclear"
            case .outputLost: return "output-lost"
            case .listenerPaused: return "listener-paused"
            case .iOSSaidNo: return "iOS-said-no"
            case .iOSDidNotSay: return "iOS-did-not-say"
            case .tooLate: return "too-late"
            }
        }
    }

    enum Answer: Equatable {
        case carryOn
        /// Call `waited` with this after `olderWait` seconds.
        case wait(Int)
        case stay(WhyNot)
    }

    /// How long to give iOS 27's recommendation once the older notification says that the interruption is over, as
    /// the new one decides. **Provisional**: Apple gives no time.
    static let olderWait: TimeInterval = 1
    /// A wait that took longer than this, in seconds, was cut off by iOS suspending the app. It may be hours later,
    /// when the listener opens the app, and nothing is to start then.
    static let longestWait: TimeInterval = 10
    /// The player can say that it has paused before iOS says why. An interruption this many seconds from that, or
    /// less, is taken as the cause. **Provisional**: Apple gives no time.
    static let pauseBeforeStart: TimeInterval = 2

    private struct Open {
        let since: Date
        /// Nil while playback may still carry on after it.
        var whyNot: WhyNot?
        /// iOS has said that it is over, and playback isn't to carry on. What begins next is another one.
        var isSettled = false
    }

    private var open: Open?
    /// How many there have been: the number of the one that is open, or was last.
    private(set) var number = 0
    /// When the player last paused with nobody here asking it to, if no cause is known.
    private var ownPause: Date?
    /// What the older notification said as it ended, while the new one is waited for. The number tells one wait
    /// from any other, so that one which has been called off does nothing.
    private var wait: (number: Int, since: Date, shouldResume: Bool)?
    private var waits = 0
    /// Only the listener can play after this.
    private var isOutputLost = false
    /// It was last playing through something other than the phone's own speaker.
    private var wasElsewhere = false

    var isWaiting: Bool { wait != nil }

    /// Why playback isn't to carry on after the interruption that is open. Nil if it may.
    var whyNot: WhyNot? {
        guard let open else { return isOutputLost ? .outputLost : .noInterruption }
        return open.whyNot
    }

    /// When the one that is open began.
    var since: Date? { open?.since }

    // MARK: - What iOS says

    /// The player has paused, with nobody here asking it to. That alone doesn't say why.
    mutating func pausedItself(at date: Date) {
        ownPause = isOutputLost ? nil : date
    }

    /// Something else has the audio. `wasPlaying` is whether it was playing until then, or waiting to. `isClear` is
    /// false if iOS didn't say whether that was an interruption.
    ///
    /// False if this is part of the one already open. Nothing tells a repeat from a second interruption, such as a
    /// call during an alarm, so that never lets playback carry on where it wasn't to.
    mutating func began(wasPlaying: Bool, isClear: Bool = true, at date: Date) -> Bool {
        let hadJustPaused = ownPause.map { abs(date.timeIntervalSince($0)) <= Self.pauseBeforeStart } ?? false
        ownPause = nil
        // What was said of the one before, or so far of this one, isn't about what has only now begun.
        wait = nil
        if let before = open, !before.isSettled {
            if !isClear { setWhyNot(.unclear) }
            return false
        }
        number += 1
        open = Open(since: date)
        if isOutputLost {
            setWhyNot(.outputLost)
        } else if !wasPlaying, !hadJustPaused {
            setWhyNot(.wasNotPlaying)
        } else if !isClear {
            setWhyNot(.unclear)
        }
        return true
    }

    /// iOS 27's recommendation, which decides, whatever the older notification says. Whatever isn't clearly a
    /// recommendation to resume isn't one.
    mutating func recommended(_ shouldResume: Bool) -> Answer {
        wait = nil
        if shouldResume, whyNot == nil { return .carryOn }
        return settle(.iOSSaidNo)
    }

    /// The older notification says that the interruption is over. **Provisional**: it may be all that comes, so it
    /// is followed, but only once the recommendation has had time to come. Said twice, both have to say to resume.
    mutating func olderEnded(shouldResume: Bool, at date: Date) -> Answer {
        guard whyNot == nil else { return settle(.iOSDidNotSay) }
        waits += 1
        wait = (waits, date, shouldResume && wait?.shouldResume != false)
        return .wait(waits)
    }

    /// The time to wait has passed. Nil if that wait has been called off.
    mutating func waited(_ number: Int, at date: Date) -> Answer? {
        guard let wait, wait.number == number else { return nil }
        self.wait = nil
        // Either way, in case the phone's clock was changed.
        guard abs(date.timeIntervalSince(wait.since)) <= Self.longestWait else { return settle(.tooLate) }
        if wait.shouldResume, whyNot == nil { return .carryOn }
        return settle(.iOSDidNotSay)
    }

    /// The output changed while it was playing, or waiting to, or not. `isOldGone` is whether iOS says that the one
    /// before has gone, and `wasOnPhone` whether that was the phone's own speaker, if it says. `isOnPhone` is whether
    /// it is now. True if that is a lost output.
    ///
    /// Not every change is one. Headphones being connected isn't, nor is a call taking its own output.
    mutating func outputChanged(isOldGone: Bool, wasOnPhone: Bool?, isOnPhone: Bool, isPlaying: Bool) -> Bool {
        // Even if there is another to move to: the listener didn't choose it.
        if isOldGone, wasOnPhone != true {
            outputLost()
            return true
        }
        guard isPlaying else { return false }
        // **Provisional**: any move to the phone's speaker, whatever reason is given. That may be the listener's
        // choice in Control Center, who then has to play it again.
        if wasElsewhere, isOnPhone {
            outputLost()
            return true
        }
        wasElsewhere = !isOnPhone
        return false
    }

    /// The output has gone.
    mutating func outputLost() {
        isOutputLost = true
        ownPause = nil
        wait = nil
        setWhyNot(.outputLost)
    }

    /// Whether it can start by itself where the sound would now go. It can be found to have lost its output only
    /// now, as iOS may not have said so. Ask before each start that the listener didn't ask for.
    func mayStart(isOnPhone: Bool) -> Bool {
        !isOutputLost && !(wasElsewhere && isOnPhone)
    }

    // MARK: - What is done here

    /// It is to play, as the listener asked, and iOS has let it have the audio.
    mutating func listenerPlayed(isOnPhone: Bool) {
        forget()
        isOutputLost = false
        wasElsewhere = !isOnPhone
    }

    /// The listener asked it to play, and iOS refused it the audio, as during a call. Apple says that a
    /// recommendation can follow. As the listener has asked for it since, playback may carry on then, even if it
    /// wasn't to before.
    mutating func listenerRefused(isOnPhone: Bool, at date: Date) {
        let since = open?.isSettled == false ? open?.since : nil
        if since == nil { number += 1 }
        listenerPlayed(isOnPhone: isOnPhone)
        open = Open(since: since ?? date)
    }

    /// The listener has paused it. That stands, whatever iOS says later.
    mutating func listenerPaused() {
        ownPause = nil
        wait = nil
        setWhyNot(.listenerPaused)
    }

    /// It is to carry on, and iOS has let it have the audio. If iOS refuses, call nothing: only another word from
    /// iOS is a reason to try again.
    mutating func carriedOn(isOnPhone: Bool) {
        forget()
        wasElsewhere = !isOnPhone
    }

    /// The listener has loaded another episode or none is loaded, it has ended with nothing to follow, or iOS has
    /// restarted what plays audio. None of those is to start anything later. If another follows an end, this isn't
    /// called: what is open may still carry on with that one.
    mutating func forget() {
        open = nil
        ownPause = nil
        wait = nil
    }

    /// The first reason given stands, as the one that explains the pause.
    private mutating func setWhyNot(_ whyNot: WhyNot) {
        guard let open, open.whyNot == nil else { return }
        self.open?.whyNot = whyNot
    }

    /// The open one is over, and playback doesn't carry on, for this reason unless there was one already.
    private mutating func settle(_ reason: WhyNot) -> Answer {
        setWhyNot(reason)
        open?.isSettled = true
        return .stay(whyNot ?? reason)
    }
}
