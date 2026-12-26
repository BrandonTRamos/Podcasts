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
    private let retention: PCMRetention
    private let lookaheadFrames: Int64
    private(set) var manualOverride = false
    var isPreparing: Bool { !held.isEmpty }
    var hasReadFailure: Bool {
        if case .failure? = terminal { return true }
        return false
    }
    private var held = [PCMRetention.Block]()
    private var replay = ArraySlice<PCMRetention.Block>()
    private var remainder: PCMChunk?
    private var unstored: PCMChunk?
    private var terminal: PCMSourceReadResult?

    init(
        manifest: PreparedManifest, format: PCMFormat, baseSpeed: Float, smartSpeed: Bool,
        manualPosition: Double?, startingAt position: Double? = nil, retention: PCMRetention = PCMRetention()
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
        self.retention = retention
        // Join consecutive commercials before rounding inward to whole frames. Otherwise
        // a fractional boundary could leak one sample between two parts of the same ad.
        var ranges = [Range<Int64>]()
        for entry in manifest.playbackIntervals {
            let limit = entry.end
            // Suppress the entire contiguous break, including through a renderer refill.
            if let manualPosition, entry.start <= manualPosition, manualPosition < limit {
                manualOverride = true
                continue
            }
            // A decimal on a frame boundary can multiply to the adjacent Double
            // (2894.2 × 44100 is just below 127634220). Still round real fractions inward.
            guard let start = Int64(exactly: (entry.start * rate).nextDown.rounded(.up)),
                  let end = Int64(exactly: (limit * rate).nextUp.rounded(.down)),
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

    /// During ordinary playback, start decoding long breaks with up to four
    /// listening seconds in reserve. Never make startup wait for a deeper buffer.
    func preparationDepth(at seconds: Double, speed: Float) -> Double {
        guard let ad = breaks.first, Double(ad.count) >= 90 * rate,
              Double(ad.lowerBound) / rate - seconds <= 6 * Double(speed) else { return 0 }
        return 4 * Double(speed)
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
        } else if let block = replay.popFirst() {
            if replay.isEmpty { replay = [] }
            guard let chunk = try? block.read() else { return (.fallback(.decoderFailure), nil) }
            retention.reusing(block)
            input = .frames(chunk)
        } else if let chunk = unstored {
            unstored = nil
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
        do {
            held.append(try retention.hold(chunk))
        } catch {
            // Never discard the pull that hit the storage limit. It follows
            // the retained prefix and precedes the next decoder read.
            unstored = chunk
            return abandon("size", queued: playableSeconds)
        }
        guard contiguous else { return abandon("discontinuity", queued: playableSeconds) }
        guard canPrepare else { return miss("low-buffer", queued: playableSeconds) }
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
            "start": .seconds(Double(held.first?.mediaStartFrame ?? ad.lowerBound) / rate),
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
            guard let chunk = try? first.read() else { return (.fallback(.decoderFailure), nil) }
            remainder = chunk.slice(ad.upperBound..<first.mediaEndFrame)
            replay = tail.dropFirst() + replay
        }
        held.removeAll()
        return (nil, interval)
    }
}

/// Decode-queue only. The cut and stream rewind window share each block, including
/// its storage charge. Keep the head in RAM so a missed deadline can play at once.
/// Spill only overflow, in small unlinked files released as playback advances.
final class PCMRetention {
    private let memoryLimit: Int
    private let spillLimit: Int
    private var blockCount = 0

    init(memoryLimit: Int = 48 * 1024 * 1024, spillLimit: Int = 256 * 1024 * 1024) {
        self.memoryLimit = memoryLimit
        self.spillLimit = spillLimit
    }

    private(set) var memoryBytes = 0
    private var spillBytes = 0
    private weak var segment: Segment?
    private weak var latest: Block?
    private var failedStreamEnd: Int64?

    fileprivate final class Segment {
        let file: FileHandle
        var length = 0

        init() throws {
            let url = try StreamCacheStorage.createTempFile()
            defer { StreamCacheStorage.removeFile(at: url) }
            file = try FileHandle(forUpdating: url)
        }

        func append(_ chunk: PCMChunk) throws -> Int {
            let offset = length
            try file.seek(toOffset: UInt64(offset))
            for channel in chunk.channels {
                try channel.withUnsafeBytes { try file.write(contentsOf: $0) }
            }
            length += chunk.byteCount
            return offset
        }
    }

    fileprivate final class Block {
        let mediaStartFrame: Int64
        let mediaEndFrame: Int64
        private let format: PCMFormat
        var sampleRate: Double { format.sampleRate }
        private let samples: PCMChunk?
        private let spill: (Segment, Int)?
        private let owner: PCMRetention

        init(_ chunk: PCMChunk, owner: PCMRetention, segment: Segment?) throws {
            self.owner = owner
            format = chunk.format
            mediaStartFrame = chunk.mediaStartFrame
            mediaEndFrame = chunk.mediaEndFrame
            if let segment {
                spill = (segment, try segment.append(chunk))
                samples = nil
                owner.spillBytes += chunk.byteCount
            } else {
                samples = chunk
                spill = nil
                owner.memoryBytes += chunk.byteCount
            }
        }

        deinit {
            owner.blockCount -= 1
            let bytes = Int(mediaEndFrame - mediaStartFrame) * Int(format.channelCount) * MemoryLayout<Float>.stride
            if spill == nil { owner.memoryBytes -= bytes } else { owner.spillBytes -= bytes }
        }

        func read() throws -> PCMChunk {
            if let samples { return samples }
            guard let (segment, offset) = spill else { throw CocoaError(.fileReadUnknown) }
            let count = Int(mediaEndFrame - mediaStartFrame)
            try segment.file.seek(toOffset: UInt64(offset))
            var channels = [[Float]]()
            for _ in 0..<format.channelCount {
                var samples = [Float](repeating: 0, count: count)
                try samples.withUnsafeMutableBytes { bytes in
                    guard let data = try segment.file.read(upToCount: bytes.count), data.count == bytes.count else {
                        throw CocoaError(.fileReadCorruptFile)
                    }
                    data.copyBytes(to: bytes)
                }
                channels.append(samples)
            }
            return PCMChunk(channels: channels, mediaStartFrame: mediaStartFrame, format: format)
        }
    }

    private func store(_ chunk: PCMChunk) throws -> Block {
        // Bound metadata too, even for a source returning one frame per pull.
        guard blockCount < 32_768 else { throw CocoaError(.fileWriteOutOfSpace) }
        let block: Block
        if memoryBytes + chunk.byteCount <= memoryLimit {
            block = try Block(chunk, owner: self, segment: nil)
        } else {
            guard spillBytes + chunk.byteCount <= spillLimit else { throw CocoaError(.fileWriteOutOfSpace) }
            let current: Segment
            if let segment, segment.length < 4 * 1024 * 1024 {
                current = segment
            } else {
                current = try Segment()
                segment = current
            }
            block = try Block(chunk, owner: self, segment: current)
        }
        blockCount += 1
        return block
    }

    // Share only the block just supplied by stream read or replay. A decoder
    // discontinuity can supply different samples at identical frame offsets.
    fileprivate func reusing(_ block: Block) {
        failedStreamEnd = nil
        latest = block
    }

    fileprivate func storeStreamBlock(_ chunk: PCMChunk) -> Block? {
        let block = try? store(chunk)
        latest = block
        failedStreamEnd = block == nil ? chunk.mediaEndFrame : nil
        return block
    }

    fileprivate func hold(_ chunk: PCMChunk) throws -> Block {
        // A failed stream write clears the rewind window. Retrying now could
        // fit in the freed space and falsely commit a cut without exact Undo.
        guard failedStreamEnd != chunk.mediaEndFrame else { throw CocoaError(.fileWriteOutOfSpace) }
        defer { latest = nil }
        if let latest, latest.mediaStartFrame == chunk.mediaStartFrame, latest.mediaEndFrame == chunk.mediaEndFrame {
            return latest
        }
        return try store(chunk)
    }
}

private extension PCMChunk {
    var byteCount: Int { frameCount * Int(format.channelCount) * MemoryLayout<Float>.stride }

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
    let retention: PCMRetention

    init(retention: PCMRetention = PCMRetention()) {
        self.retention = retention
    }

    private var chunks: [PCMRetention.Block] = []
    private var replay = ArraySlice<PCMRetention.Block>()
    private var replayStart: Int64 = 0
    private var decoderFrame: Int64?
    private var undo: (frame: Int64, expires: ContinuousClock.Instant)?

    // Undo uses the same exact samples even after the renderer crosses the
    // jump and normal pruning has caught up with the post-break playhead.
    func preserveUndo(for interval: PreparedManifest.Interval, now: ContinuousClock.Instant = .now) {
        guard let rate = chunks.first?.sampleRate,
              let frame = Int64(exactly: (interval.start * rate).rounded()) else { return }
        // Allow five seconds for main-queue delivery before the 15-second UI offer.
        undo = (frame, now.advanced(by: .seconds(20)))
    }

    func read(from source: any PCMAudioSource, maxFrames: Int) -> PCMSourceReadResult {
        if let next = replay.popFirst() {
            if replay.isEmpty { replay = [] }
            guard let chunk = try? next.read() else { return .fallback(.decoderFailure) }
            retention.reusing(next)
            if replayStart > next.mediaStartFrame {
                return .frames(chunk.slice(replayStart..<next.mediaEndFrame))
            }
            return .frames(chunk)
        }
        let input = source.read(maxFrames: maxFrames)
        guard case .frames(let chunk) = input else { return input }
        if let last = chunks.last, last.mediaEndFrame != chunk.mediaStartFrame {
            chunks.removeAll()
        }
        decoderFrame = chunk.mediaEndFrame
        if let stored = retention.storeStreamBlock(chunk) {
            chunks.append(stored)
        } else {
            // Never rewind through a hole. The reader still owns its prefix.
            chunks.removeAll()
        }
        return input
    }

    func discard(before frame: Int64, now: ContinuousClock.Instant = .now) {
        if let undo, undo.expires <= now { self.undo = nil }
        let boundary = min(frame, undo?.frame ?? frame)
        let count = chunks.prefix { $0.mediaEndFrame <= boundary }.count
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
        effects: PlaybackEngineEffects, speed: Float, playing: Bool, queue: DispatchQueue, retention: PCMRetention?,
        log: ((StaticString, Date, LogDetails) -> Void)?, wake: @escaping @Sendable (Int64?) -> Void
    ) -> AdBreakReader? {
        guard let engine, let manifest = engine.manifest, let source, let format else { return nil }
        var reader: AdBreakReader?
        if effects.skipsAds(in: engine) && source.canPrepareAdBreak {
            reader = AdBreakReader(manifest: manifest, format: format, baseSpeed: speed,
                                   smartSpeed: effects.smartSpeed, manualPosition: effects.manualPosition, startingAt: seconds,
                                   retention: retention ?? PCMRetention())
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
