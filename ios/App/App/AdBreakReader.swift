import Foundation

/// Runs on the decode queue. Read forward once, retaining the original samples until the
/// next speech is in hand. A slow stream can then play straight through without a seek.
/// One pull per call keeps the engine's normal yield and cancellation budget intact.
final class AdBreakReader {
    typealias Interval = PreparedManifest.Interval
    typealias Output = (output: PCMSourceReadResult?, skipped: Interval?)

    private var breaks: ArraySlice<Range<Int64>>
    private var missed = [Range<Int64>]()
    private let rate: Double
    private let maxGapFrames: Double
    private let duration: Double
    private var closingStart: Int64?
    fileprivate static func frameBudget(for format: PCMFormat) -> Int64 {
        48 * 1024 * 1024 / (Int64(max(1, format.channelCount)) * 4)
    }

    private let maxFrames: Int64
    private let lookaheadFrames: Int64
    private(set) var manualOverride = false
    var isPreparing: Bool { !held.isEmpty }
    var hasReadFailure: Bool {
        if case .failure? = terminal { return true }
        return false
    }
    private var held = [PCMChunk]()
    private var replay = ArraySlice<PCMChunk>()
    private var remainder: PCMChunk?
    private var terminal: PCMSourceReadResult?

    init(
        manifest: PreparedManifest, format: PCMFormat, baseSpeed: Float, smartSpeed: Bool,
        manualPosition: Double?, startingAt position: Double? = nil
    ) {
        let rate = format.sampleRate
        self.rate = rate
        // A few seconds of source silence can shrink to a fraction of a
        // listening second. Distant ads must never delay the first sound.
        maxGapFrames = rate * (smartSpeed ? 5 : Double(baseSpeed))
        duration = manifest.durationSeconds
        // Reserve 200 ms of listening time, including at 3×. Smart Speed
        // can retain an entire pause head and guard before emitting PCM.
        let guardTime = smartSpeed ? LookaheadSilenceTrimmer.preSpeechGuardSeconds
            + LookaheadSilenceTrimmer.windowSeconds : 0
        lookaheadFrames = Int64(((0.2 * Double(baseSpeed) + guardTime) * rate).rounded(.up))
        // Bound rollback storage even for malformed or very long intervals.
        maxFrames = Self.frameBudget(for: format)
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
            if let manualPosition, entry.start <= manualPosition, manualPosition < limit {
                manualOverride = true
                continue
            }
            guard let start = Int64(exactly: (entry.start * rate).rounded(.up)),
                  let end = Int64(exactly: (limit * rate).rounded(.down)),
                  start >= 0, start < end else { continue }
            if limit == duration { closingStart = start }
            ranges.append(start..<end)
        }
        breaks = ranges[...]
        if let position, let first = Int64(exactly: (position * rate).rounded()) {
            while let ad = breaks.first, ad.upperBound <= first { breaks.removeFirst() }
            if let ad = breaks.first {
                let lead = Double(ad.lowerBound) - Double(first)
                let maxLead = smartSpeed ? maxGapFrames : 0.5 * Double(baseSpeed) * rate
                primingOpening = lead > 0 ? lead <= maxLead : hasNearbyBreak(after: ad)
            }
        }
    }

    private func hasNearbyBreak(after ad: Range<Int64>) -> Bool {
        guard let next = breaks.dropFirst().first else { return false }
        return Double(next.lowerBound - ad.upperBound) <= maxGapFrames
    }

    func canRetry(at seconds: Double) -> Bool {
        guard let frame = Int64(exactly: (seconds * rate).rounded()) else { return false }
        return missed.contains { $0.contains(frame) }
    }

    private var hasOutput = false
    // When starting inside a break, the first retained passage may be almost
    // entirely silence. Prime through nearby cuts before running the render clock.
    // One timer covers all of them, including gaps between decode pumps.
    private(set) var primingOpening = false
    func finishOpening() {
        guard primingOpening else { return }
        primingOpening = false
        deadline = .none
    }

    private enum Deadline { case none, armed, elapsed }
    private var deadline = Deadline.none
    private var waitingForBytes = false
    // A nil key belongs to the shared opening wait. An individual break
    // can still arm its own playback timer after the renderer starts.
    var onWait: ((TimeInterval, Int64?) -> Void)?
    var onLog: ((StaticString, Date, LogDetails) -> Void)?
    var playbackWanted = false {
        didSet {
            guard playbackWanted && !oldValue else { return }
            if primingOpening {
                armWait(seconds: 2, start: nil)
            } else if !hasOutput && waitingForBytes, let ad = breaks.first {
                armWait(seconds: 2, start: ad.lowerBound)
            }
        }
    }

    private func armWait(seconds: TimeInterval, start: Int64?) {
        guard deadline == .none else { return }
        deadline = .armed
        onWait?(seconds, start)
    }

    // Several breaks can share an epoch. Once bytes arrive a timer may no longer
    // interrupt decoding, but a second gap cannot spend the same headroom twice.
    func expireWait(for start: Int64?, playableSeconds: Double = .nan) -> Bool {
        guard playbackWanted, deadline == .armed else { return false }
        if let start {
            guard !primingOpening, breaks.first?.lowerBound == start else { return false }
        } else {
            guard primingOpening else { return false }
            finishOpening()
        }
        // A stall in the passage before an ad did not spend that ad's own
        // playback headroom. Active decoding still cannot buy a second wait.
        deadline = held.isEmpty && hasOutput ? .none : .elapsed
        // Wake at the end of the opening hold even if the source stopped
        // between breaks, or the decoder is still yielding between pumps.
        guard waitingForBytes else { return start == nil }
        _ = miss("deadline", queued: playableSeconds)
        return true
    }

    func read(canPrepare: Bool, playableSeconds: Double = 0, pull: () -> PCMSourceReadResult) -> Output {
        if playableSeconds >= 1 { finishOpening() }
        let step = advance(canPrepare: canPrepare, playableSeconds: playableSeconds, pull: pull)
        if case .frames? = step.output { hasOutput = true }
        return step
    }

    private func advance(canPrepare: Bool, playableSeconds: Double, pull: () -> PCMSourceReadResult) -> Output {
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
            if case .waiting = input {
                // Leave the existing 250 ms playback guard and 50 ms to enqueue the
                // retained samples. Repeated network callbacks never extend the deadline.
                waitingForBytes = true
                guard playbackWanted, !primingOpening else { return (input, nil) }
                guard deadline != .elapsed else { return miss("deadline", queued: playableSeconds) }
                let seconds = hasOutput ? playableSeconds - 0.30 : 2
                guard canPrepare, seconds.isFinite, seconds > 0 else { return miss("low-buffer", queued: playableSeconds) }
                armWait(seconds: seconds, start: ad.lowerBound)
                return (input, nil)
            }
            terminal = input
            if case .eof = input, let end = held.last?.mediaEndFrame {
                // Only a manifest closing edge can absorb rounding between 16 kHz analysis
                // and the native decoder. Never extend an interior cut.
                if ad.lowerBound == closingStart, abs(Double(end) / rate - duration) <= 1 / 16_000 + 1 / rate {
                    return commit(ad.lowerBound..<end, closing: true)
                }
                if end > ad.upperBound { return commit(ad) }
            }
            if case .eof = input { return abandon("short-tail", queued: playableSeconds) }
            if case .fallback = input { return abandon("fallback", queued: playableSeconds) }
            return abandon("read-error", queued: playableSeconds)
        }

        waitingForBytes = false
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
        guard contiguous else { return abandon("discontinuity", queued: playableSeconds) }
        guard canPrepare else { return miss("low-buffer", queued: playableSeconds) }
        guard ad.upperBound - first <= maxFrames else { return abandon("size", queued: playableSeconds) }
        // Require a little playable audio after the cut, or the full intervening
        // passage if another break follows closely. EOF can prove a shorter tail.
        let next = breaks.dropFirst().first?.lowerBound ?? Int64.max
        let needed = min(lookaheadFrames, next - ad.upperBound)
        guard chunk.mediaEndFrame - ad.upperBound >= needed else { return (nil, nil) }
        return commit(ad)
    }

    // Keep playing after a missed deadline. Only a fresh Play inside that
    // interval may retry it. Manual intervals never enter the reader.
    private func miss(_ reason: StaticString, queued: Double) -> Output {
        if let ad = breaks.first { missed.append(ad) }
        return abandon(reason, queued: queued)
    }

    private func abandon(_ reason: StaticString, queued: Double) -> Output {
        finishOpening()
        deadline = .none
        waitingForBytes = false
        let ad = breaks.removeFirst()
        onLog?("ad retained", Date(), [
            "start": .seconds(Double(held[0].mediaStartFrame) / rate),
            "end": .seconds(Double(ad.upperBound) / rate), "why": .word(reason), "queued": .number(queued)
        ])
        replay = held[...] + replay
        held.removeAll()
        return (nil, nil)
    }

    private func commit(_ ad: Range<Int64>, closing: Bool = false) -> Output {
        let interval = Interval(start: Double(held[0].mediaStartFrame) / rate, end: closing ? duration : Double(ad.upperBound) / rate)
        waitingForBytes = false
        if !hasNearbyBreak(after: ad) { finishOpening() }
        breaks.removeFirst()
        if !primingOpening { deadline = .none }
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

/// A compressed stream can seek only to a packet (sometimes an estimated byte
/// offset). Keep the original PCM ahead of the playhead for exact reprocessing
/// after an interruption or settings change. Chunks share storage with the ad
/// reader, including its rollback audio. Only the decode queue accesses this.
final class BufferedStreamFrames {
    private var chunks: [PCMChunk] = []
    private var replay = ArraySlice<PCMChunk>()
    private var replayStart: Int64 = 0
    private var decoderFrame: Int64?

    func read(from source: any PCMAudioSource, maxFrames: Int) -> PCMSourceReadResult {
        if let next = replay.popFirst() {
            if replay.isEmpty { replay = [] }
            if replayStart > next.mediaStartFrame {
                return .frames(next.slice(replayStart..<next.mediaEndFrame))
            }
            return .frames(next)
        }
        let input = source.read(maxFrames: maxFrames)
        guard case .frames(let chunk) = input else { return input }
        if let last = chunks.last, last.mediaEndFrame != chunk.mediaStartFrame {
            chunks.removeAll()
        }
        decoderFrame = chunk.mediaEndFrame
        chunks.append(chunk)
        // Even very long silences and multiple successive ads must fit a bounded window.
        let limit = AdBreakReader.frameBudget(for: chunk.format)
        discard(before: chunk.mediaEndFrame - limit)
        return input
    }

    func discard(before frame: Int64) {
        let count = chunks.prefix { $0.mediaEndFrame <= frame }.count
        if count > 0 { chunks.removeFirst(count) }
    }

    func rewind(to frame: Int64) -> Bool {
        if decoderFrame == frame {
            replay = []
            return true
        }
        let tail = chunks.drop { $0.mediaEndFrame <= frame }
        guard let first = tail.first, first.mediaStartFrame <= frame else { return false }
        replayStart = frame
        replay = tail
        return true
    }
}

extension AdBreakReader {
    /// Install one reader per clock epoch. Arm waits on the decode queue and let
    /// the worker reject stale callbacks before touching the current reader.
    static func prepare(
        engine: PlaybackEngineSource?, source: (any PCMAudioSource)?, at seconds: Double, format: PCMFormat?,
        effects: PlaybackEngineEffects, speed: Float, playing: Bool, queue: DispatchQueue,
        log: ((StaticString, Date, LogDetails) -> Void)?, wake: @escaping @Sendable (Int64?) -> Void
    ) -> AdBreakReader? {
        guard let engine, let manifest = engine.manifest, let source, let format else { return nil }
        var reader: AdBreakReader?
        if effects.skipsAds(in: engine) && source.canPrepareAdBreak {
            reader = AdBreakReader(manifest: manifest, format: format, baseSpeed: speed,
                                   smartSpeed: effects.smartSpeed, manualPosition: effects.manualPosition, startingAt: seconds)
            reader?.onLog = log
            reader?.onWait = { delay, start in
                queue.asyncAfter(deadline: .now() + delay) { wake(start) }
            }
            reader?.playbackWanted = playing
        }
        log?("ad playback", Date(), [
            "from": .word(engine.fromWord), "at": .seconds(seconds), "intervals": .whole(manifest.intervals.count),
            "enabled": .flag(effects.automaticAdSkipping), "exact": .flag((source as? StreamingPCMSource)?.exactPosition ?? true),
            "reader": .flag(reader != nil), "manual": .flag(reader?.manualOverride == true)
        ])
        return reader
    }
}
