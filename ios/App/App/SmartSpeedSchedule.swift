import Foundation

/// Smart Speed transitions reported by `AudioProcessingTap`, held until the playhead reaches their media time.
///
/// The tap sees audio before it is heard, as the player renders ahead of the playhead. Applied as soon as it is
/// reported, a boost would start while speech is still playing. Each `player.rate` change also flushes the audio
/// pipeline, and the tap then reads again from the playhead, so it can report the same transitions again, or
/// corrected ones. A newer report is the tap's newer knowledge: it replaces whatever was pending from its time on.
///
/// Pure Swift with no AVFoundation, so it compiles on both macOS (`AppTests`) and iOS (`App`) and is unit tested.
struct SmartSpeedSchedule: Sendable {
    /// A boost shorter than this is not worth two rate changes, each of which flushes the audio pipeline.
    static let minimumBoostSpanSeconds: Double = 0.3
    /// How early a "leave boost" is due, so the start of the speech that ends a silence is not played fast.
    static let unboostLeadSeconds: Double = 0.05

    private struct Pending: Sendable {
        let transition: SmartSpeedTransition
        /// Finite seconds on the item's timeline, or `nil` when it is due at once.
        let time: Double?

        /// The playhead position at which it is due, or `-infinity` when it is due at once.
        var dueTime: Double {
            guard let time else { return -.infinity }
            return transition.isBoosted ? time : time - SmartSpeedSchedule.unboostLeadSeconds
        }

        func isDue(at position: Double) -> Bool {
            time == nil || position >= dueTime
        }
    }

    /// Ordered by media time, those with none first.
    private var pending: [Pending] = []
    /// Whether the last transition handed out by `takeDue` was a boost, as the state the pending ones follow.
    private var isTakenBoosted = false

    init() {}

    var isEmpty: Bool { pending.isEmpty }

    /// The playhead position at which the earliest pending transition is due: `-infinity` if it is due at once,
    /// and `nil` if none is pending.
    var nextDueTime: Double? { pending.first?.dueTime }

    /// Adds a newly reported transition, dropping every pending one at or after its media time first. One with no
    /// media time (or a non-finite one) is due at once, and replaces all that are pending.
    ///
    /// A "leave boost" whose matching "enter boost" is still pending, less than `minimumBoostSpanSeconds` before it,
    /// drops both. The enter only matches if the state before it was not boosted: one reported again while already
    /// boosted changes nothing, and the leave is then still needed.
    mutating func add(_ transition: SmartSpeedTransition) {
        let time = transition.mediaTime.flatMap { $0.isFinite ? $0 : nil }
        if let time {
            pending.removeAll { entry in entry.time.map { $0 >= time } ?? false }
        } else {
            pending.removeAll()
        }
        if !transition.isBoosted, let time, let last = pending.last, last.transition.isBoosted,
           last.transition.generation == transition.generation, let start = last.time,
           time - start < Self.minimumBoostSpanSeconds {
            let before = pending.count >= 2 ? pending[pending.count - 2].transition.isBoosted : isTakenBoosted
            if !before {
                pending.removeLast()
                return
            }
        }
        pending.append(Pending(transition: transition, time: time))
    }

    /// Removes every pending transition that is due with the playhead at `position`, in order, and returns the last
    /// of them, which is the state to be in. `nil` if none is due. A "leave boost" is due `unboostLeadSeconds` before
    /// its time, an "enter boost" exactly at it. A position that is not a number reaches no time.
    mutating func takeDue(at position: Double) -> SmartSpeedTransition? {
        var due: SmartSpeedTransition?
        // In order only: a later one is never handed out before an earlier one that is not yet due.
        while let first = pending.first, first.isDue(at: position) {
            due = first.transition
            pending.removeFirst()
        }
        if let due { isTakenBoosted = due.isBoosted }
        return due
    }

    /// Forgets every pending transition, and the state they followed.
    mutating func clear() {
        pending.removeAll()
        isTakenBoosted = false
    }
}
