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
    private var moves = 0
    /// The furthest, in seconds, that it can have played since it was last seen: it is seen more often than that.
    private static let furthestUnseen = 5.0
    private(set) var isMoving = false

    init(at seconds: Double) {
        held = seconds
        seen = seconds
    }

    /// Where it is, given where the player says that it is.
    func position(player seconds: Double) -> Double {
        held ?? (seconds.isFinite ? max(seconds, 0) : seen)
    }

    /// It is to move here. Returns which move this is, for `arrived`.
    mutating func move(to seconds: Double) -> Int {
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
    mutating func played(to seconds: Double) {
        guard !isMoving, seconds.isFinite else { return }
        held = nil
        seen = max(seconds, 0)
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
