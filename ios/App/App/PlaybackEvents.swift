import Foundation

/// What the loaded episode is doing, as JavaScript is told it (`NativeLoaded` in `src/native/audio.ts`).
enum PlaybackStatus: String, Codable {
    case paused, waiting, playing, failed

    /// In the playback log.
    var word: StaticString {
        switch self {
        case .paused: return "paused"
        case .waiting: return "waiting"
        case .playing: return "playing"
        case .failed: return "failed"
        }
    }
}

/// Tells how far an episode has really played on, from where it is seen to be. Each use of it starts afresh at times
/// of its own.
struct PlayedOn {
    /// A position further on than this from the last, in seconds, is a move, not playback.
    private static let longestTick = 5.0

    private var last: Double?

    /// It is playing, and has got to here. Returns how far it has played since the last time, or nil if it hasn't.
    mutating func played(to position: Double) -> Double? {
        let moved = last.map { position - $0 } ?? 0
        last = position
        return moved > 0 && moved < Self.longestTick ? moved : nil
    }
}

/// Tells when playback starts, pauses, stalls and recovers, for a line each
/// in the playback log, from the player's many changes. `QueuePlayer` tells
/// it of those.
///
/// Waiting is a stall only if it was playing, and has run out of audio. It
/// isn't at the start, nor after a move until it has played on from there. A
/// stall is told of twice, in either order, and is one line.
struct PlaybackEvents {
    /// A pause notification can lag a later Play. A nonzero rate already
    /// reflects that request even if the transport status still says paused.
    static func pausedItself(isPaused: Bool, rate: Float, toldToPlay: Bool) -> Bool {
        isPaused && rate == 0 && toldToPlay
    }

    enum Event: Equatable {
        case started
        case paused
        case stalled
        /// It plays again, this many seconds after it stalled or failed, with its file loaded afresh this many times.
        case recovered(after: TimeInterval, retries: Int)
    }

    /// How many failures and how many tries get a line, until it plays again. With no network they can go on for
    /// hours, which would leave no room in the log for what came before.
    private static let mostTries = 5

    private var status = PlaybackStatus.paused
    /// It has played, and not been paused since.
    private var hasStarted = false
    /// It hasn't been moved since it last played on.
    private var canStall = false
    /// When it stalled or failed, if it hasn't played since.
    private var silentSince: Date?
    private var playedOn = PlayedOn()
    private var failures = 0
    private var retries = 0

    /// This is its status, whether or not that is new. `isOutOfAudio` is whether the player says it waits for more.
    mutating func changed(to new: PlaybackStatus, isOutOfAudio: Bool, at date: Date) -> Event? {
        let old = status
        status = new
        switch new {
        case .playing:
            guard old != .playing else { return nil }
            guard hasStarted else {
                stopped()
                status = .playing
                hasStarted = true
                canStall = true
                return .started
            }
            return recovered(at: date)
        case .waiting:
            return isOutOfAudio ? stalled(at: date) : nil
        case .paused:
            let wasPaused = old == .paused
            stopped()
            return wasPaused ? nil : .paused
        case .failed:
            stopped()
            return nil
        }
    }

    /// The player says that it has run out of audio.
    mutating func stalled(at date: Date) -> Event? {
        guard hasStarted, canStall, silentSince == nil else { return nil }
        silentSince = date
        playedOn = PlayedOn()
        return .stalled
    }

    /// It is playing, and has got to here.
    mutating func played(to position: Double, at date: Date) -> Event? {
        guard playedOn.played(to: position) != nil else { return nil }
        canStall = true
        // Its status needn't have changed when it stalled.
        return recovered(at: date)
    }

    /// The listener has moved it.
    mutating func moved() {
        canStall = false
        playedOn = PlayedOn()
        // Whatever happens next says nothing about the place where it stalled.
        if silentSince != nil { hasStarted = false }
        silentSince = nil
    }

    /// Its file has failed. False if there have been too many for this one to have a line.
    mutating func failed(isTryingAgain: Bool, at date: Date) -> Bool {
        guard isTryingAgain else {
            stopped()
            return true
        }
        silentSince = silentSince ?? date
        failures += 1
        return failures <= Self.mostTries
    }

    /// Its file is being loaded afresh. False if there have been too many for this one to have a line.
    mutating func retried(at date: Date) -> Bool {
        silentSince = silentSince ?? date
        retries += 1
        return retries <= Self.mostTries
    }

    /// It has ended, or is no longer loaded, which have lines of their own.
    mutating func stopped() {
        self = PlaybackEvents()
    }

    private mutating func recovered(at date: Date) -> Event? {
        guard let since = silentSince else { return nil }
        let event = Event.recovered(after: date.timeIntervalSince(since), retries: retries)
        silentSince = nil
        failures = 0
        retries = 0
        return event
    }
}
