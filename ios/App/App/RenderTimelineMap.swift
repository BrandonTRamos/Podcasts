import Foundation

/// Pure-Swift ordered `(renderTime <-> mediaTime)` mapping table for trimmed PCM sample buffers enqueued into
/// `AVSampleBufferAudioRenderer`.
///
/// Compiles on both macOS (`AppTests`) and iOS (`App`) with zero `UIKit`, `Capacitor`, or `AVAudioSession` imports.
///
/// Each entry maps one contiguous rendered time interval `[renderStart, renderEnd]` linearly to its exact original
/// episode interval `[mediaStart, mediaEnd]`. Adjacent contiguous segments with no cut between them coalesce into a
/// single entry so memory stays tiny over multi-hour episodes, while pruning drops old entries well behind the
/// playhead without losing recent history needed for automatic-flush recovery.
struct RenderTimelineMap: Sendable {
    struct Entry: Equatable, Sendable {
        let renderStart: Double
        let renderEnd: Double
        let mediaStart: Double
        let mediaEnd: Double

        var renderDuration: Double { renderEnd - renderStart }
        var mediaDuration: Double { mediaEnd - mediaStart }
    }

    /// Tolerance used when coalescing adjacent contiguous segments with zero cut between them.
    private static let contiguousEpsilon: Double = 1e-6

    private(set) var entries: [Entry] = []
    private var lastMonotonicMediaTime: Double?

    init() {}

    var count: Int { entries.count }
    var isEmpty: Bool { entries.isEmpty }
    var lastRenderEnd: Double? { entries.last?.renderEnd }
    var lastMediaEnd: Double? { entries.last?.mediaEnd }

    /// Appends a contiguous rendered PCM block using exact integer sample counts at `sampleRate` to avoid
    /// cumulative floating-point drift across thousands of chunks.
    mutating func append(
        renderStartFrame: Int64,
        frameCount: Int64,
        mediaStartFrame: Int64,
        sampleRate: Double
    ) {
        guard frameCount > 0, sampleRate.isFinite, sampleRate > 0 else { return }
        let renderStart = Double(renderStartFrame) / sampleRate
        let renderEnd = Double(renderStartFrame + frameCount) / sampleRate
        let mediaStart = Double(mediaStartFrame) / sampleRate
        let mediaEnd = Double(mediaStartFrame + frameCount) / sampleRate
        append(renderStart: renderStart, renderEnd: renderEnd, mediaStart: mediaStart, mediaEnd: mediaEnd)
    }

    /// Appends a mapped interval `[renderStart, renderEnd] -> [mediaStart, mediaEnd]`.
    mutating func append(renderStart: Double, renderEnd: Double, mediaStart: Double, mediaEnd: Double) {
        guard renderStart.isFinite, renderEnd.isFinite, mediaStart.isFinite, mediaEnd.isFinite,
              renderEnd > renderStart else {
            return
        }
        let clampedRenderStart = max(renderStart, 0)
        let clampedRenderEnd = max(renderEnd, clampedRenderStart)
        let clampedMediaStart = max(mediaStart, 0)
        let clampedMediaEnd = max(mediaEnd, clampedMediaStart)

        if let last = entries.last,
           abs(last.renderEnd - clampedRenderStart) <= Self.contiguousEpsilon,
           abs(last.mediaEnd - clampedMediaStart) <= Self.contiguousEpsilon {
            let lastSlope = last.renderDuration > 0 ? last.mediaDuration / last.renderDuration : 1.0
            let nextRenderDuration = clampedRenderEnd - clampedRenderStart
            let nextSlope = nextRenderDuration > 0 ? (clampedMediaEnd - clampedMediaStart) / nextRenderDuration : 1.0
            if abs(lastSlope - nextSlope) <= Self.contiguousEpsilon {
                entries[entries.count - 1] = Entry(
                    renderStart: last.renderStart,
                    renderEnd: clampedRenderEnd,
                    mediaStart: last.mediaStart,
                    mediaEnd: clampedMediaEnd
                )
                return
            }
        }

        entries.append(
            Entry(
                renderStart: clampedRenderStart,
                renderEnd: clampedRenderEnd,
                mediaStart: clampedMediaStart,
                mediaEnd: clampedMediaEnd
            )
        )
    }

    /// Pure lookup mapping any synchronizer `renderTime` (seconds) to exact original episode `mediaTime` (seconds).
    ///
    /// Does not mutate monotonic playback state, making it safe for out-of-band lookups such as automatic-flush
    /// recovery timestamps (`AVSampleBufferAudioRendererFlushTimeKey`). Never returns negative, NaN, or infinite values.
    func mediaTime(forRenderTime renderTime: Double) -> Double? {
        guard !entries.isEmpty, renderTime.isFinite else { return nil }
        if renderTime <= entries[0].renderStart {
            return max(entries[0].mediaStart, 0)
        }
        if let last = entries.last, renderTime >= last.renderEnd {
            return max(last.mediaEnd, 0)
        }

        // Binary search for the last entry with `entry.renderStart <= renderTime`.
        var low = 0
        var high = entries.count - 1
        while low < high {
            let mid = (low + high + 1) / 2
            if entries[mid].renderStart <= renderTime {
                low = mid
            } else {
                high = mid - 1
            }
        }

        let entry = entries[low]
        if renderTime >= entry.renderEnd {
            return max(entry.mediaEnd, 0)
        }
        let duration = entry.renderDuration
        guard duration > 0 else { return max(entry.mediaStart, 0) }
        let fraction = min(max((renderTime - entry.renderStart) / duration, 0), 1)
        let mapped = entry.mediaStart + fraction * entry.mediaDuration
        return mapped.isFinite ? max(mapped, 0) : max(entry.mediaStart, 0)
    }

    /// Maps `renderTime` to exact episode `mediaTime` while suppressing tiny backwards clock jitter during normal
    /// monotonic playback. Cleared automatically on `clear()`.
    mutating func monotonicMediaTime(forRenderTime renderTime: Double) -> Double? {
        guard let mapped = mediaTime(forRenderTime: renderTime) else { return nil }
        if let previous = lastMonotonicMediaTime, mapped < previous {
            return previous
        }
        lastMonotonicMediaTime = mapped
        return mapped
    }

    /// Drops entries well behind `renderTime` (older than `renderTime - keepMarginSeconds`) while always retaining
    /// at least the most recent entry so boundary queries never fail.
    mutating func prune(beforeRenderTime renderTime: Double, keepMarginSeconds: Double = 5.0) {
        guard entries.count > 1, renderTime.isFinite else { return }
        let cutoff = renderTime - max(keepMarginSeconds, 0)
        var dropCount = 0
        while dropCount < entries.count - 1 && entries[dropCount].renderEnd < cutoff {
            dropCount += 1
        }
        if dropCount > 0 {
            entries.removeFirst(dropCount)
        }
    }

    /// Removes all entries and resets monotonic tracking (called on seek, flush, or episode switch).
    mutating func clear() {
        entries.removeAll(keepingCapacity: true)
        lastMonotonicMediaTime = nil
    }
}
