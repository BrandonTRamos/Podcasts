import Foundation

/// What Smart Speed did over one stretch of playing, for one `smart speed` line in the playback log as it ends.
///
/// Smart Speed's design rests on things not yet measured on a phone: how far ahead of the playhead the tap reads,
/// and how often a rate change makes it read again. This counts them. How to read the line is in
/// `docs/iphone/native-audio.md`.
///
/// Pure Swift with no AVFoundation, so it compiles on both macOS (`AppTests`) and iOS (`App`) and is unit tested.
struct SmartSpeedStats {
    /// A look-ahead outside this, in seconds, is not the tap reading ahead of what plays: it is from before a move or
    /// a reset.
    static let lookAheadRange: ClosedRange<Double> = 0...60

    private var boosts = 0
    private var refusedAhead = 0
    private var refusedBuffer = 0
    private var late = 0
    private var watchdog = 0
    private var worstLate = 0.0
    private var aheadMin: Double?
    private var aheadMax: Double?
    private var boostedSeconds = 0.0
    /// When the boost now on began, or when the last line was taken during it.
    private var boostedSince: Date?
    /// The tap's own counts when the last line was taken.
    private var rereadsTaken: UInt64 = 0
    private var preparesTaken: UInt64 = 0

    init() {}

    /// The rate was raised for a boost.
    mutating func boosted() {
        boosts += 1
    }

    /// An "enter boost" was refused (`SmartSpeedRatePolicy.Refusal`).
    mutating func refused(_ refusal: SmartSpeedRatePolicy.Refusal) {
        switch refusal {
        case .lookAhead: refusedAhead += 1
        case .buffer: refusedBuffer += 1
        }
    }

    /// A boost was ended because the tap's analysed time was not a number or behind the playhead.
    mutating func watchdogEnded() {
        watchdog += 1
    }

    /// A "leave boost" was applied with the playhead this many seconds past its media time. Not late if it is not more
    /// than zero.
    mutating func left(lateBy seconds: Double) {
        guard seconds.isFinite, seconds > 0 else { return }
        late += 1
        worstLate = max(worstLate, seconds)
    }

    /// How far past the playhead the tap had analysed, in seconds, seen as it played.
    mutating func sampled(lookAhead seconds: Double) {
        guard seconds.isFinite, Self.lookAheadRange.contains(seconds) else { return }
        aheadMin = min(aheadMin ?? seconds, seconds)
        aheadMax = max(aheadMax ?? seconds, seconds)
    }

    /// Whether the player is boosted from now on, for the time spent boosted.
    mutating func boosting(_ isBoosted: Bool, at date: Date) {
        if isBoosted {
            if boostedSince == nil { boostedSince = date }
        } else if let since = boostedSince {
            boostedSeconds += max(0, date.timeIntervalSince(since))
            boostedSince = nil
        }
    }

    /// The line's details since the last was taken, given the tap's counts now, and starts counting again. `nil` if
    /// there is nothing to say: no count, and no look-ahead seen. Time boosted alone is not enough, as a boost always
    /// counts in the stretch in which it began.
    mutating func take(at date: Date, rereads: UInt64, prepares: UInt64) -> LogDetails? {
        if let since = boostedSince {
            boostedSeconds += max(0, date.timeIntervalSince(since))
            boostedSince = max(since, date)
        }
        let newRereads = Int(truncatingIfNeeded: rereads &- rereadsTaken)
        let newPrepares = Int(truncatingIfNeeded: prepares &- preparesTaken)
        let hasAny = boosts != 0 || refusedAhead != 0 || refusedBuffer != 0 || late != 0 || watchdog != 0
            || newRereads != 0 || newPrepares != 0 || aheadMin != nil
        let details: LogDetails = [
            "boosts": .whole(boosts),
            "refusedAhead": .whole(refusedAhead),
            "refusedBuffer": .whole(refusedBuffer),
            "late": .whole(late),
            "worstLate": .number(worstLate),
            "watchdog": .whole(watchdog),
            "aheadMin": aheadMin.map { LogValue.number($0) } ?? "unknown",
            "aheadMax": aheadMax.map { LogValue.number($0) } ?? "unknown",
            "boosted": .seconds(boostedSeconds),
            "rereads": .whole(newRereads),
            "prepares": .whole(newPrepares)
        ]
        let since = boostedSince
        self = SmartSpeedStats()
        boostedSince = since
        rereadsTaken = rereads
        preparesTaken = prepares
        return hasAny ? details : nil
    }
}
