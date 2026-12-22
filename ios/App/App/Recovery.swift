import Foundation

/// Decides what to do when the loaded recording fails, or goes nowhere.
/// `RecordingFile` waits, and `QueuePlayer` does it. Nothing here waits for JavaScript, which may be stopped.
struct Recovery {
    enum Step: Equatable {
        /// Load the file afresh, where it had got to, after this many seconds.
        case tryAgain(after: TimeInterval)
        /// Load it afresh when it is next played. Nothing is lost meanwhile.
        case whenPlayed
        case giveUp
    }

    /// The wait before each try, when a file that had got going fails.
    static let waits: [TimeInterval] = [1, 4, 10]
    /// The wait before each try after those, for as long as the network is at fault.
    static let networkWait: TimeInterval = 30
    /// The wait before loading a file afresh that has stopped, with a network: longer each time, up to the last.
    static let stuckWaits: [TimeInterval] = [20, 40, 60]
    /// The same, once the network has come back.
    static let stuckWaitOnline: TimeInterval = 5
    /// A file that has played on for this many seconds has settled: what happens next is dealt with from the start.
    static let settledSeconds = 10.0

    /// Native code moved on to it, and the listener may not be looking. So a lost network isn't a reason to give up on
    /// it, even if it has never got going.
    var isMovedOnTo = false
    /// The file has been ready to play since the listener had it loaded, though it may have failed since.
    private(set) var hasGotGoing = false
    private var tries = 0
    private var timesStuck = 0
    private var playedOn = PlayedOn()
    /// How far it has played on since it last failed, or was last stuck, in seconds.
    private var playedSeconds = 0.0

    mutating func becameReady() {
        hasGotGoing = true
    }

    /// The file has failed. `wanted` is whether it was playing, or waiting to.
    mutating func failed(wanted: Bool, network: Bool) -> Step {
        playedOn = PlayedOn()
        playedSeconds = 0
        guard wanted else { return .whenPlayed }
        guard hasGotGoing || (isMovedOnTo && network) else { return .giveUp }
        tries += 1
        if tries <= Self.waits.count { return .tryAgain(after: Self.waits[tries - 1]) }
        return network ? .tryAgain(after: Self.networkWait) : .giveUp
    }

    /// Each range has already had one quick retry. Allow longer drops even
    /// during initial buffering, but never loop on a broken book or server.
    mutating func bookFailed(_ error: BookStreamError?, wanted: Bool) -> Step {
        guard wanted, error == .network else { return .giveUp }
        playedOn = PlayedOn()
        playedSeconds = 0
        let waits = Self.waits + [Self.networkWait]
        guard tries < waits.count else { return .giveUp }
        defer { tries += 1 }
        return .tryAgain(after: waits[tries])
    }

    /// How long to give a file that has just stopped, before loading it afresh. Nil to leave it alone: it has
    /// never got going, and a slow network is no reason to start over.
    var stuckWait: TimeInterval? {
        hasGotGoing ? Self.stuckWaits[min(timesStuck, Self.stuckWaits.count - 1)] : nil
    }

    /// It was still stopped after that, and is being loaded afresh.
    mutating func wasStuck() {
        timesStuck += 1
        playedOn = PlayedOn()
        playedSeconds = 0
    }

    /// It is playing, and has got to here.
    mutating func played(to position: Double) {
        guard let seconds = playedOn.played(to: position) else { return }
        playedSeconds += seconds
        guard playedSeconds >= Self.settledSeconds else { return }
        tries = 0
        timesStuck = 0
    }
}
