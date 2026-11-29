import Foundation

/// Where a loaded episode is, in seconds.
///
/// The player's own position can't always be taken as it is: it is zero until
/// a file has loaded, and the old one until a move has been made. So a place
/// asked for, or paused at, is held to the digit until the player plays on
/// from it. JavaScript relies on that to tell whether a place has changed.
struct Place {
    /// The place held, until the player's own position is to be taken.
    private var held: Double?
    /// The player's own position when it was last taken.
    private var seen: Double
    /// When it got to `seen`.
    private var seenAt = Date.distantPast
    /// The place when `takeChange` was last called, or where it was loaded.
    private var taken: Double
    private var moves = 0
    /// The furthest, in seconds, that it can have played since it was last seen: it is seen more often than that.
    private static let furthestUnseen = 5.0
    private(set) var isMoving = false

    init(at seconds: Double) {
        held = seconds
        seen = seconds
        taken = seconds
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
        let now = held ?? seen
        guard now != taken else { return nil }
        taken = now
        return (now, seenAt)
    }

    /// It is to move here. Returns which move this is, for `arrived`.
    mutating func move(to seconds: Double, at: Date = Date()) -> Int {
        // A file loaded afresh is moved to where the episode already is.
        if seconds != held ?? seen { seenAt = at }
        held = seconds
        seen = seconds
        isMoving = true
        moves += 1
        return moves
    }

    /// The player has made this move. False if it has been given another since, which is still to be made.
    mutating func arrived(_ move: Int) -> Bool {
        guard move == moves else { return false }
        isMoving = false
        return true
    }

    /// The player is playing, and says that it is here: that is taken from now on, unless it is still to move.
    mutating func played(to seconds: Double, at: Date = Date()) {
        guard !isMoving, seconds.isFinite else { return }
        let seconds = max(seconds, 0)
        // Told of the same place again, it got there when it was first told of it.
        if held != nil || seconds != seen { seenAt = at }
        held = nil
        seen = seconds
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
        isMoving = false
        moves += 1
    }
}
