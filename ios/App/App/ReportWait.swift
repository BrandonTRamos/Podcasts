import Foundation

/// Decides when iOS has had its time to report on the downloads that ended
/// while the app was suspended or not running. Nothing says when all of its
/// reports have come, so each download with no task is given a while. After
/// that, it counts as cut off. The app's launch is waited after even if none
/// is missing, as iOS may still have more to say of one that had stopped.
struct ReportWait {
    /// How long to give iOS, in seconds.
    static let time: TimeInterval = 5

    /// The downloads with no task that are being given their time. Nil if it isn't being waited for.
    private var waitedFor: Set<DownloadTask>?
    private var began = ContinuousClock.now
    private var hasWaited = false

    /// iOS has had its time, as far as is known.
    var isSettled: Bool { hasWaited && waitedFor == nil }

    /// iOS's tasks have been looked at, and these downloads have none. Returns whether to start waiting: look again
    /// once `time` has passed, and then call `timeIsUp`.
    mutating func looked(missing: [DownloadTask], at now: ContinuousClock.Instant = .now) -> Bool {
        guard waitedFor == nil, !hasWaited || !missing.isEmpty else { return false }
        waitedFor = Set(missing)
        began = now
        return true
    }

    /// `time` has passed, and these have no task now. Returns those that are cut off, and whether to wait again, as
    /// above.
    mutating func timeIsUp(
        missing: [DownloadTask], at now: ContinuousClock.Instant = .now
    ) -> (cutOff: [DownloadTask], waitAgain: Bool) {
        guard let waitedFor else { return ([], false) }
        // It was the app that was stopped for so long, and iOS doesn't report to it then.
        let wasSuspended = began.duration(to: now) > .seconds(Self.time * 2)
        let cutOff = wasSuspended ? [] : missing.filter { waitedFor.contains($0) }
        // Any that have come to be missing since are given their time too.
        let rest = wasSuspended ? missing : missing.filter { !waitedFor.contains($0) }
        if wasSuspended || !rest.isEmpty {
            self.waitedFor = Set(rest)
            began = now
            return (cutOff, true)
        }
        self.waitedFor = nil
        hasWaited = true
        return (cutOff, false)
    }
}
