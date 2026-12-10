import Foundation

/// Smart Speed transitions reported by `AudioProcessingTap`, held until the playhead reaches their media time.
///
/// The tap sees audio before it is heard, as the player renders ahead of the playhead. Applied as soon as it is
/// reported, a boost would start while speech is still playing. After a discontinuity the tap can report the same
/// transitions again, or corrected ones (a `player.rate` change was believed to cause one, but did not on the owner's
/// iPhone). A newer report is the tap's newer knowledge: it replaces whatever was pending from its time on.
///
/// Pure Swift with no AVFoundation, so it compiles on both macOS (`AppTests`) and iOS (`App`) and is unit tested.
struct SmartSpeedSchedule: Sendable {
    /// How early a "leave boost" is due, in seconds of media, so that the rate change back to base speed, and any gap
    /// it causes, falls in the silence (`SmartSpeedController.unboostLeadSeconds`). Not a finite number of at least
    /// zero counts as zero.
    var unboostLeadSeconds: Double = 0

    private struct Pending: Sendable {
        let transition: SmartSpeedTransition
        /// Finite seconds on the item's timeline, or `nil` when it is due at once.
        let time: Double?

        /// The playhead position at which it is due, or `-infinity` when it is due at once.
        func dueTime(lead: Double) -> Double {
            guard let time else { return -.infinity }
            return transition.isBoosted ? time : time - lead
        }

        func isDue(at position: Double, lead: Double) -> Bool {
            time == nil || position >= dueTime(lead: lead)
        }
    }

    /// Ordered by media time, those with none first.
    private var pending: [Pending] = []

    init() {}

    var isEmpty: Bool { pending.isEmpty }

    private var lead: Double {
        unboostLeadSeconds.isFinite ? max(unboostLeadSeconds, 0) : 0
    }

    /// The playhead position at which the earliest pending transition is due: `-infinity` if it is due at once,
    /// and `nil` if none is pending.
    var nextDueTime: Double? { pending.first?.dueTime(lead: lead) }

    /// Adds a newly reported transition, dropping every pending one at or after its media time first. One with no
    /// media time (or a non-finite one) is due at once, and replaces all that are pending.
    ///
    /// A boost too short to be worth two rate changes is never reported: the tap confirms a long enough silence first
    /// (`SmartSpeedController.silenceConfirmSeconds`).
    mutating func add(_ transition: SmartSpeedTransition) {
        let time = transition.mediaTime.flatMap { $0.isFinite ? $0 : nil }
        if let time {
            pending.removeAll { entry in entry.time.map { $0 >= time } ?? false }
        } else {
            pending.removeAll()
        }
        pending.append(Pending(transition: transition, time: time))
    }

    /// Removes every pending transition that is due with the playhead at `position`, in order, and returns the last
    /// of them, which is the state to be in. `nil` if none is due. A "leave boost" is due `unboostLeadSeconds` before
    /// its time, an "enter boost" exactly at it. A position that is not a number reaches no time.
    mutating func takeDue(at position: Double) -> SmartSpeedTransition? {
        let leadSeconds = lead
        var due: SmartSpeedTransition?
        // In order only: a later one is never handed out before an earlier one that is not yet due.
        while let first = pending.first, first.isDue(at: position, lead: leadSeconds) {
            due = first.transition
            pending.removeFirst()
        }
        return due
    }

    /// Forgets every pending transition.
    mutating func clear() {
        pending.removeAll()
    }
}
