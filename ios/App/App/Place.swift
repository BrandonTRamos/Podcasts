import Foundation

/// Where a loaded episode is, in seconds.
///
/// The player's own position can't always be taken as it is: it is zero until
/// a file has loaded, and the old one until a move has been made. So a place
/// asked for, or paused at, is held to the digit until the player plays on
/// from it. JavaScript relies on that to tell whether a place has changed.
struct Place {
    /// What is known of whether the loaded file has the place.
    enum Fit {
        /// Nothing. It is from another file, run or device, and may be past this file's end.
        case unknown
        /// It was past the end, so it was brought back (`End.unplayed`).
        case broughtBack
        /// The file played to it, or the listener chose it there.
        case known
    }

    /// What it means that the player says that its file has ended.
    enum End: Equatable {
        /// The episode played to its end, and is there.
        case here
        /// It played to its end, and was moved from here only after that, before this was told of.
        case since(Double)
        /// It was already to move elsewhere, so it has not ended.
        case elsewhere
        /// The place was at or past its file's end, so it ended at once, with nothing played. That isn't an end.
        case unplayed

        /// The player can say that it has paused just before it says that its file has ended, or just after. A pause
        /// within this many seconds of the end, with no other known cause, was the end's.
        private static let pauseAtEnd: TimeInterval = 1

        /// Whether to play on now that the file has ended, be that with the next episode, or with this one from where
        /// it has been moved. If not, whichever it is stays paused.
        ///
        /// `pausedItself` is when the player last paused with nobody here asking, if no cause is known yet. At the end
        /// it pauses by itself, which says nothing against playing on. Any other pause does: the listener's, an
        /// interruption's, or one for a lost output.
        static func isToPlayOn(isWanted: Bool, pausedItself: Date?, endedAt: Date) -> Bool {
            isWanted || pausedItself.map { abs(endedAt.timeIntervalSince($0)) <= pauseAtEnd } ?? false
        }
    }

    private struct Move {
        /// When it was first asked for, of those not made yet.
        let since: Date
        /// Where it was then, and what was known of that.
        let from: Double
        let fit: Fit
    }

    /// The place held, until the player's own position is to be taken.
    private var held: Double?
    /// The player's own position when it was last taken.
    private var seen: Double
    /// When it got to `seen`.
    private var seenAt = Date.distantPast
    /// The place when `takeChange` was last called, or where it was loaded.
    private var lastRead: Double
    private var moves = 0
    private var moving: Move?
    /// Where the player first played from, since it was put where it is or given a new file.
    private var playedFrom: Double?
    private(set) var fit = Fit.unknown
    /// How far it has to play, in seconds, to show that its file has the place. The player can move by a little less
    /// than this as it finds that it is at its end.
    private static let leastPlayed = 0.25
    /// A move to this close to the end, in seconds, is one to the end.
    private static let closeToEnd = 1.0
    /// The furthest, in seconds, that it can have played since it was last seen: it is seen more often than that.
    private static let furthestUnseen = 5.0
    /// How far before the end, in seconds, to bring back a place that is at or past it.
    private static let beforeEnd = 5.0

    var isMoving: Bool { moving != nil }
    var hasChange: Bool { (held ?? seen) != lastRead }

    init(at seconds: Double) {
        held = seconds
        seen = seconds
        lastRead = seconds
    }

    /// Where it is, given where the player says that it is.
    func position(player seconds: Double) -> Double {
        held ?? (seconds.isFinite ? max(seconds, 0) : seen)
    }

    /// The place and when it got there, if it has moved since this was last called, or since it was loaded. Only
    /// one that it was played, moved or stopped at: what the player says at other times can be wrong.
    ///
    /// The time is when the player was last seen to get there, and not when it is found to have stopped. iOS can
    /// stop it and suspend the app before saying so, and the app may hear of it only hours later: with the time
    /// then, an old place would win over anything changed on another device since.
    @discardableResult
    mutating func takeChange() -> (seconds: Double, at: Date)? {
        guard hasChange else { return nil }
        lastRead = held ?? seen
        return (lastRead, seenAt)
    }

    /// It is to move here, which the loaded file is known to have or not. Returns which move this is, for `arrived`.
    mutating func move(to seconds: Double, fit: Fit = .unknown, at: Date = Date()) -> Int {
        moving = moving ?? Move(since: at, from: held ?? seen, fit: self.fit)
        self.fit = fit
        playedFrom = nil
        // A file loaded afresh is moved to where the episode already is.
        if seconds != held ?? seen { seenAt = at }
        held = seconds
        seen = seconds
        moves += 1
        return moves
    }

    /// The player has made this move. False if it has been given another since, which is still to be made.
    mutating func arrived(_ move: Int, finished: Bool = true) -> Bool {
        guard move == moves else { return false }
        if !finished { cancelMove() }
        moving = nil
        return true
    }

    /// A seek that never landed must not change the book's listening position.
    mutating func cancelMove() {
        guard let moving else { return }
        held = moving.from
        seen = moving.from
        fit = moving.fit
        self.moving = nil
        moves += 1
    }

    /// The player is playing, and says that it is here: that is taken from now on, unless it is still to move.
    mutating func played(to seconds: Double, at: Date = Date()) {
        guard !isMoving, seconds.isFinite else { return }
        let seconds = max(seconds, 0)
        // Told of the same place again, it got there when it was first told of it.
        if held != nil || seconds != seen { seenAt = at }
        held = nil
        seen = seconds
        let from = playedFrom ?? seconds
        playedFrom = from
        if seconds - from >= Self.leastPlayed { fit = .known }
    }

    /// A verified cut can reach EOF before the first periodic position. Its source
    /// frames were decoded, so this is a known position even on a very short listen.
    mutating func skipped(to seconds: Double) {
        guard !isMoving, seconds.isFinite else { return }
        played(to: seconds)
        fit = .known
    }

    /// The player has stopped, and says that it is here. That isn't taken if it is far from where the player was
    /// last seen: a file that is failing can say that it is at the start.
    mutating func stay(at seconds: Double) {
        let now = position(player: seconds)
        held = abs(now - seen) <= Self.furthestUnseen ? now : seen
    }

    /// The file has been taken away, so its player has no position, and any move it was making is off.
    mutating func lostFile() {
        held = held ?? seen
        moving = nil
        moves += 1
        playedFrom = nil
        fit = .unknown
    }

    /// What it means that the player's file, of this length if it is known, ended at this time. That can be told of
    /// only after the listener has moved it.
    func end(at date: Date, length: Double?) -> End {
        if let moving {
            if date < moving.since { return moving.fit == .unknown ? .elsewhere : .since(moving.from) }
            guard let length, let held, held >= length - Self.closeToEnd else { return .elsewhere }
        }
        return fit == .unknown ? .unplayed : .here
    }

    // MARK: - Places and lengths

    /// The nearest place to this in an episode of this length. Nil is not known.
    static func within(_ place: Double, length: Double?) -> Double {
        max(min(place, length ?? .infinity), 0)
    }

    /// Where to play on from in a file of this length, for a place that may be from another file (`Fit`). A stream or
    /// a copy can be shorter than the file that it is from, probably as each has its own adverts. At or past its end,
    /// the episode would end at once, with nothing played.
    static func fitting(_ place: Double, length: Double) -> Double {
        guard length.isFinite, length > 0, place >= length else { return place }
        return max(length - beforeEnd, 0)
    }

    /// The same, where the episode did end at once. Its length wasn't known before then, or was wrong.
    static func broughtBack(_ place: Double, length: Double) -> Double {
        let isLengthKnown = length.isFinite && length > 0
        return max((isLengthKnown ? min(place, length) : place) - beforeEnd, 0)
    }
}
