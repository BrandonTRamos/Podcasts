import Foundation

/// What Smart Speed did over one stretch of playing, for one `smart speed` line in the playback log as it ends.
///
/// It counts what Smart Speed's design rests on: how far ahead of the playhead the tap reads, how often it reads
/// again after a discontinuity, what each of Smart Speed's own rate changes costs in real time, and what trimming
/// silences in the tap did (`SilenceTrimmer`). How to read the line is in `docs/iphone/native-audio.md`.
///
/// Pure Swift with no AVFoundation, so it compiles on both macOS (`AppTests`) and iOS (`App`) and is unit tested.
struct SmartSpeedStats {
    /// A look-ahead outside this, in seconds, is not the tap reading ahead of what plays: it is from before a move or
    /// a reset.
    static let lookAheadRange: ClosedRange<Double> = 0...60
    /// A wait that begins this many real seconds or less after a Smart Speed rate change is put down to it.
    static let waitAfterRateChangeSeconds: TimeInterval = 1
    /// How long after a rate change a `played()` tick must come to measure what it cost, in real seconds.
    static let gapSettleSeconds: TimeInterval = 0.4
    /// Less real time than this since a rate change is too little to measure its cost by.
    static let gapShortestSeconds: TimeInterval = 0.1

    /// The tap's own counts (`AudioEffectsState.tapCounts`): all since the app started, but `drift` and
    /// `bufferFrames`, which are as they are now.
    struct TapCounts: Equatable {
        var rereads: UInt64 = 0
        var prepares: UInt64 = 0
        /// Buffers the tap was given with Smart Speed on.
        var checks: UInt64 = 0
        /// Buffers in which silence was dropped.
        var trims: UInt64 = 0
        var trimmedMicroseconds: UInt64 = 0
        var pulls: UInt64 = 0
        var shortPulls: UInt64 = 0
        var gaveUp: UInt64 = 0
        var capped: UInt64 = 0
        /// Seconds of media that what is heard runs ahead of the player's clock.
        var drift: Double = 0
        /// Frames in the last buffer the tap was given with Smart Speed on; 0 if none.
        var bufferFrames = 0
        /// Buffers that began before where an extra pull had ended, with no discontinuity flagged.
        var rewinds: UInt64 = 0
    }

    /// A Smart Speed rate change whose cost in real time is not yet measured.
    private struct RateChange {
        let at: Date
        let playhead: Double
        let rate: Double
        let isBoost: Bool
    }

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
    private var taken = TapCounts()
    private var waits = 0
    private var waited = 0.0
    private var gapIn = 0.0
    private var gapOut = 0.0
    private var gapWorst: Double?
    /// When Smart Speed last changed the rate, for a wait just after it.
    private var rateChangedAt: Date?
    /// When a wait put down to a rate change began, until it plays again.
    private var waitingSince: Date?
    private var unmeasured: RateChange?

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

    /// Smart Speed changed the rate to `rate`, with the playhead at `playhead`. Measures the one before, if it is not
    /// measured yet.
    mutating func rateChanged(at date: Date, playhead: Double, rate: Double, isBoost: Bool) {
        measureGap(at: date, playhead: playhead)
        rateChangedAt = date
        unmeasured = RateChange(at: date, playhead: playhead, rate: rate, isBoost: isBoost)
    }

    /// It plays, with the playhead at `playhead`: measures what the last rate change cost, once it has had
    /// `gapSettleSeconds` to settle.
    mutating func played(at date: Date, playhead: Double) {
        guard let change = unmeasured, date.timeIntervalSince(change.at) >= Self.gapSettleSeconds else { return }
        measureGap(at: date, playhead: playhead)
    }

    /// Smart Speed was cleared (a pause, move, speed change, stall or file change): what happens next is not down to
    /// its last rate change.
    mutating func cancelRateChange() {
        rateChangedAt = nil
        unmeasured = nil
    }

    /// The player's `timeControlStatus` changed: it now waits to play, plays, or neither (paused).
    mutating func statusChanged(isWaiting: Bool, isPlaying: Bool, at date: Date) {
        if isWaiting {
            guard waitingSince == nil, let changed = rateChangedAt else { return }
            let after = date.timeIntervalSince(changed)
            guard after >= 0, after <= Self.waitAfterRateChangeSeconds else { return }
            waits += 1
            waitingSince = date
        } else if let since = waitingSince {
            if isPlaying { waited += max(0, date.timeIntervalSince(since)) }
            waitingSince = nil
        }
    }

    /// The real time that the unmeasured rate change cost by `date`: the time elapsed, less the time the media
    /// advanced would take at its rate. Signed, as the rate is not exact.
    private mutating func measureGap(at date: Date, playhead: Double) {
        guard let change = unmeasured else { return }
        unmeasured = nil
        let elapsed = date.timeIntervalSince(change.at)
        let advanced = playhead - change.playhead
        guard elapsed.isFinite, advanced.isFinite, change.rate.isFinite, change.rate > 0,
              elapsed >= Self.gapShortestSeconds else { return }
        let gap = elapsed - advanced / change.rate
        guard gap.isFinite else { return }
        if change.isBoost { gapIn += gap } else { gapOut += gap }
        gapWorst = max(gapWorst ?? gap, gap)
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
    /// there is nothing to say: no count, no look-ahead seen, and no buffer given to the tap with Smart Speed on.
    /// Time boosted alone is not enough, as a boost always counts in the stretch in which it began, and nor are waits
    /// and gaps, which follow a boost, or the drift, which is left from before.
    mutating func take(at date: Date, tap: TapCounts) -> LogDetails? {
        if let since = boostedSince {
            boostedSeconds += max(0, date.timeIntervalSince(since))
            boostedSince = max(since, date)
        }
        func delta(_ now: UInt64, _ then: UInt64) -> Int { Int(truncatingIfNeeded: now &- then) }
        let newRereads = delta(tap.rereads, taken.rereads)
        let newPrepares = delta(tap.prepares, taken.prepares)
        let newChecks = delta(tap.checks, taken.checks)
        let newTrims = delta(tap.trims, taken.trims)
        let trimmed = Double(tap.trimmedMicroseconds &- taken.trimmedMicroseconds) / 1_000_000
        let newPulls = delta(tap.pulls, taken.pulls)
        let newShortPulls = delta(tap.shortPulls, taken.shortPulls)
        let newGaveUp = delta(tap.gaveUp, taken.gaveUp)
        let newCapped = delta(tap.capped, taken.capped)
        let newRewinds = delta(tap.rewinds, taken.rewinds)
        let hasAny = boosts != 0 || refusedAhead != 0 || refusedBuffer != 0 || late != 0 || watchdog != 0
            || newRereads != 0 || newPrepares != 0 || aheadMin != nil || newChecks != 0 || newTrims != 0
            || newPulls != 0 || newShortPulls != 0 || newGaveUp != 0 || newCapped != 0 || newRewinds != 0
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
            "prepares": .whole(newPrepares),
            "waits": .whole(waits),
            "waited": .number(waited),
            "gapIn": .number(gapIn),
            "gapOut": .number(gapOut),
            "gapWorst": gapWorst.map { LogValue.number($0) } ?? "unknown",
            "trims": .whole(newTrims),
            "trimmed": .number(trimmed),
            "pulls": .whole(newPulls),
            "short": .whole(newShortPulls),
            "gaveUp": .whole(newGaveUp),
            "capped": .whole(newCapped),
            "drift": .number(tap.drift),
            "buffer": .whole(tap.bufferFrames),
            "rewinds": .whole(newRewinds)
        ]
        let since = boostedSince
        self = SmartSpeedStats()
        boostedSince = since
        taken = tap
        return hasAny ? details : nil
    }
}
