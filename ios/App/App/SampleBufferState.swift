import Foundation
import Synchronization

// MARK: - Thread-safe shared timeline & stretch summary state

final class SampleBufferState: @unchecked Sendable {
    private let lock = NSLock()
    private var activeEpoch: UInt64 = 0
    private var passStart: UInt64 = 0
    private var timelineMap = RenderTimelineMap()
    private var anchorMediaTime: Double = 0
    private var openingPending = false
    private var skippedThrough: Double = 0

    func isCurrent(_ epoch: UInt64) -> Bool {
        lock.withLock { activeEpoch == epoch }
    }

    /// A rendered skip survives a settings rebuild while its notification is in
    /// flight. A seek, replacement or replay starts a different listening pass.
    func isCurrentPass(_ epoch: UInt64) -> Bool {
        lock.withLock { epoch >= passStart && epoch <= activeEpoch }
    }

    func preparingOpening(epoch: UInt64) {
        lock.withLock { if activeEpoch == epoch { openingPending = true } }
    }

    func skipped(to seconds: Double, epoch: UInt64) {
        lock.withLock {
            guard activeEpoch == epoch else { return }
            openingPending = false
            skippedThrough = seconds
        }
    }

    private var _bufferedSeconds: Double?
    private var activeSource: (any PCMAudioSource)?

    private var stats = SmartSpeedStats()
    // A settings change can discard and recreate the same future silence many times.
    private var pendingTrims: [(time: Double, seconds: Double)] = []
    private let dataAvailablePending = Atomic<Bool>(false)
    private let wantsDataAvailable = Atomic<Bool>(true)

    func setWantsDataAvailable(_ wants: Bool) {
        wantsDataAvailable.store(wants, ordering: .releasing)
    }

    /// Returns true if a decode-queue wakeup should be dispatched (coalesced to at most one in-flight).
    func shouldScheduleDataAvailable() -> Bool {
        guard wantsDataAvailable.load(ordering: .acquiring) else { return false }
        return !dataAvailablePending.exchange(true, ordering: .acquiringAndReleasing)
    }

    func clearDataAvailablePending() {
        dataAvailablePending.store(false, ordering: .releasing)
    }

    var bufferedSeconds: Double? {
        lock.withLock { _bufferedSeconds }
    }

    func setActiveSource(_ source: (any PCMAudioSource)?) {
        lock.withLock {
            activeSource = source
        }
    }

    func cancelActiveSourceIO() {
        let source = lock.withLock { activeSource }
        source?.cancelPendingIO()
    }

    func cancelActiveSourceSeekIO() {
        let source = lock.withLock { activeSource }
        source?.cancelPendingSeekIO()
    }

    @discardableResult
    func beginEpoch(anchorMediaTime: Double) -> UInt64 {
        lock.withLock {
            passStart = resetTimeline(anchorMediaTime)
            return passStart
        }
    }

    /// A queued settings change must not supersede a newer user seek or load.
    func reanchor(_ mediaTime: Double, through renderTime: Double, ifCurrent epoch: UInt64) -> UInt64? {
        lock.withLock {
            guard epoch == activeEpoch else { return nil }
            countPlayedTrims(through: renderTime)
            return resetTimeline(mediaTime)
        }
    }

    private func resetTimeline(_ anchor: Double) -> UInt64 {
        activeEpoch &+= 1
        timelineMap.clear()
        pendingTrims.removeAll()
        openingPending = false
        skippedThrough = 0
        anchorMediaTime = anchor.isFinite ? max(anchor, 0) : 0
        return activeEpoch
    }

    func updateAnchor(_ mediaTime: Double, ifEpoch epoch: UInt64) {
        lock.withLock {
            guard epoch == activeEpoch, mediaTime.isFinite else { return }
            anchorMediaTime = max(mediaTime, 0)
        }
    }

    func appendTimeline(
        renderStartFrame: Int64,
        frameCount: Int64,
        mediaStartFrame: Int64,
        sampleRate: Double,
        epoch: UInt64
    ) {
        lock.withLock {
            guard epoch == activeEpoch else { return }
            timelineMap.append(
                renderStartFrame: renderStartFrame,
                frameCount: frameCount,
                mediaStartFrame: mediaStartFrame,
                sampleRate: sampleRate
            )
        }
    }

    func pruneTimeline(beforeRenderTime renderTime: Double, epoch: UInt64) {
        lock.withLock {
            guard epoch == activeEpoch else { return }
            countPlayedTrims(through: renderTime)
            timelineMap.prune(beforeRenderTime: renderTime, keepMarginSeconds: 5.0)
        }
    }

    /// Pure non-mutating lookup used for automatic-flush recovery and live Voice Boost re-anchoring.
    func mediaTime(forRenderTime renderTime: Double) -> Double {
        lock.withLock {
            if openingPending { return anchorMediaTime }
            return max(skippedThrough, timelineMap.mediaTime(forRenderTime: renderTime) ?? anchorMediaTime)
        }
    }

    /// Monotonic playback query used by `currentTime` and periodic position ticks.
    func monotonicMediaTime(forRenderTime renderTime: Double) -> Double {
        lock.withLock {
            if openingPending { return anchorMediaTime }
            return max(skippedThrough, timelineMap.monotonicMediaTime(forRenderTime: renderTime) ?? anchorMediaTime)
        }
    }

    func setBufferedSeconds(_ value: Double?) {
        lock.withLock {
            _bufferedSeconds = value
        }
    }

    func recordPlayed() {
        lock.withLock {
            stats.recordPlayed(engine: .sampleBuffer)
        }
    }

    func recordTrim(trimmedFrames: Int64, sampleRate: Double, cuts: Int, epoch: UInt64, at time: Double?) {
        guard trimmedFrames > 0 else { return }
        lock.withLock {
            guard activeEpoch == epoch else { return }
            if let time {
                pendingTrims.append((time, Double(trimmedFrames) / sampleRate))
            } else {
                stats.recordTrim(trimmedFrames: trimmedFrames, sampleRate: sampleRate, cuts: cuts)
            }
        }
    }

    private func countPlayedTrims(through time: Double) {
        while let first = pendingTrims.first, first.time <= time {
            stats.recordTrim(seconds: first.seconds, cuts: 1)
            pendingTrims.removeFirst()
        }
    }

    func recordUnderrun() {
        lock.withLock {
            stats.recordUnderrun()
        }
    }

    func recordAutoFlush() {
        lock.withLock {
            stats.recordAutoFlush()
        }
    }

    func takeStretchSummary(through time: Double) -> PlaybackEngineStretchSummary? {
        lock.withLock {
            countPlayedTrims(through: time)
            return stats.takeSummary()
        }
    }
}

/// Refill ordinary audio in batches. Depth and the render clock are in media
/// seconds. The timer runs in wall time, including when speed changes mid-buffer.
struct SampleBufferRefill {
    let target: Double
    private let rate: Double
    private let checksBreaks: Bool

    init(depth: Double, speed: Float, checksBreaks: Bool) {
        rate = Double(speed)
        target = depth * max(1, rate)
        self.checksBreaks = checksBreaks
    }

    /// A position callback just before the deadline can do the work in the
    /// same wakeup. Legacy skips use the entire buffer for their rollback budget.
    func due(at renderTime: Double, nextTickIn: Double, deadline: Double) -> Bool {
        checksBreaks || renderTime + nextTickIn >= deadline
    }

    /// If the renderer fills first, let it drain a useful amount before asking
    /// for more room. Near empty we need its callback as soon as it can accept PCM.
    func needsRoom(at ahead: Double) -> Bool {
        checksBreaks || ahead <= target * 0.25
    }

    func delay(ahead: Double, waiting: Bool) -> TimeInterval {
        if checksBreaks { return 0.2 }
        // When there are no bytes, only an underrun or new data needs attention.
        // Keep a floor even if a stalled render clock stops just short of empty.
        if waiting { return max(0.05, (ahead - 0.05) / rate) }
        // Leave half the queued audio in reserve. A renderer that holds less
        // than our target must be revisited sooner than a full one.
        return max(0.05, min(ahead, target) * 0.5 / rate)
    }
}
