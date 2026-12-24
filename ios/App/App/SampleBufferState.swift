import Foundation
import Synchronization

// MARK: - Thread-safe shared timeline & stretch summary state

final class SampleBufferState: @unchecked Sendable {
    private let lock = NSLock()
    private var activeEpoch: UInt64 = 0
    private var timelineMap = RenderTimelineMap()
    private var anchorMediaTime: Double = 0
    private var openingPending = false
    private var skippedThrough: Double = 0

    func isCurrent(_ epoch: UInt64) -> Bool {
        lock.withLock { activeEpoch == epoch }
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
            activeEpoch &+= 1
            timelineMap.clear()
            openingPending = false
            skippedThrough = 0
            self.anchorMediaTime = anchorMediaTime.isFinite ? max(anchorMediaTime, 0) : 0
            return activeEpoch
        }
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

    func recordTrim(trimmedFrames: Int64, sampleRate: Double, cuts: Int) {
        guard trimmedFrames > 0 || cuts > 0 else { return }
        lock.withLock {
            stats.recordTrim(trimmedFrames: trimmedFrames, sampleRate: sampleRate, cuts: cuts)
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

    func takeStretchSummary() -> PlaybackEngineStretchSummary? {
        lock.withLock {
            stats.takeSummary()
        }
    }
}
