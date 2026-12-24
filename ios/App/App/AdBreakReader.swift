import Foundation

/// Runs on the decode queue. Read forward once, retaining the original samples until the
/// next speech is in hand. A slow stream can then play straight through without a seek.
/// One pull per call keeps the engine's normal yield and cancellation budget intact.
final class AdBreakReader {
    typealias Interval = PreparedManifest.Interval
    typealias Output = (output: PCMSourceReadResult?, skipped: Interval?)

    private var breaks: ArraySlice<Range<Int64>>
    private let rate: Double
    private let duration: Double
    private let maxFrames: Int64
    var isPreparing: Bool { !held.isEmpty }
    private var held = [PCMChunk]()
    private var replay = ArraySlice<PCMChunk>()
    private var remainder: PCMChunk?
    private var terminal: PCMSourceReadResult?

    init(manifest: PreparedManifest, format: PCMFormat, manualPosition: Double? = nil) {
        let rate = format.sampleRate
        self.rate = rate
        duration = manifest.durationSeconds
        // Bound rollback storage even for malformed or very long intervals.
        maxFrames = 48 * 1024 * 1024 / (Int64(max(1, format.channelCount)) * 4)
        // Join consecutive commercials before rounding inward to whole frames. Otherwise
        // a fractional boundary could leak one sample between two parts of the same ad.
        var intervals = manifest.intervals[...]
        var ranges = [Range<Int64>]()
        while let entry = intervals.popFirst() {
            var limit = entry.end
            while let next = intervals.first, next.start == limit {
                limit = next.end
                intervals.removeFirst()
            }
            // Suppress the entire contiguous break, including through a renderer refill.
            if let manualPosition, entry.start <= manualPosition, manualPosition < limit { continue }
            guard let start = Int64(exactly: (entry.start * rate).rounded(.up)),
                  let end = Int64(exactly: (limit * rate).rounded(.down)),
                  start >= 0, start < end else { continue }
            ranges.append(start..<end)
        }
        breaks = ranges[...]
    }

    func read(canPrepare: Bool, pull: () -> PCMSourceReadResult) -> Output {
        let input: PCMSourceReadResult
        if let tail = remainder {
            remainder = nil
            input = .frames(tail)
        } else if let chunk = replay.popFirst() {
            if replay.isEmpty { replay = [] } // Release the slice's backing storage.
            input = .frames(chunk)
        } else if let terminal {
            input = terminal
        } else {
            input = pull()
        }

        guard case .frames(let chunk) = input else {
            guard !held.isEmpty, let ad = breaks.first else { return (input, nil) }
            // On a stall, retry the source after the retained samples have drained.
            if case .waiting = input { return abandon() }
            terminal = input
            if case .eof = input, let end = held.last?.mediaEndFrame,
               end > ad.upperBound || (end == ad.upperBound && duration == Double(end) / rate) {
                return commit(ad)
            }
            return abandon()
        }

        let start = chunk.mediaStartFrame
        if held.isEmpty {
            while let ad = breaks.first, ad.upperBound <= start { breaks.removeFirst() }
        }
        guard let ad = breaks.first, ad.lowerBound < chunk.mediaEndFrame else { return (input, nil) }
        if start < ad.lowerBound {
            remainder = chunk.slice(ad.lowerBound..<chunk.mediaEndFrame)
            return (.frames(chunk.slice(start..<ad.lowerBound)), nil)
        }

        let contiguous = held.last.map { $0.mediaEndFrame == start } ?? true
        held.append(chunk)
        let first = held[0].mediaStartFrame
        guard contiguous, canPrepare, ad.upperBound - first <= maxFrames else { return abandon() }
        // Require a little playable audio after the cut, or the full intervening
        // passage if another break follows closely. EOF can prove a shorter tail.
        let next = breaks.dropFirst().first?.lowerBound ?? Int64.max
        let needed = min(Int64(rate * 0.2), next - ad.upperBound)
        guard chunk.mediaEndFrame - ad.upperBound >= needed else { return (nil, nil) }
        return commit(ad)
    }

    private func abandon() -> Output {
        breaks.removeFirst()
        replay = held[...] + replay
        held.removeAll()
        return (nil, nil)
    }

    private func commit(_ ad: Range<Int64>) -> Output {
        let interval = Interval(start: Double(held[0].mediaStartFrame) / rate, end: Double(ad.upperBound) / rate)
        breaks.removeFirst()
        let tail = held.drop(while: { $0.mediaEndFrame <= ad.upperBound })
        if let first = tail.first {
            remainder = first.slice(ad.upperBound..<first.mediaEndFrame)
            replay = tail.dropFirst() + replay
        }
        held.removeAll()
        return (nil, interval)
    }
}

private extension PCMChunk {
    func slice(_ frames: Range<Int64>) -> PCMChunk {
        let range = Int(frames.lowerBound - mediaStartFrame)..<Int(frames.upperBound - mediaStartFrame)
        return PCMChunk(channels: channels.map { Array($0[range]) }, mediaStartFrame: frames.lowerBound, format: format)
    }
}
