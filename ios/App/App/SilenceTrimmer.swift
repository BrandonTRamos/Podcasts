import AVFoundation
import CoreAudioTypes
import Foundation

/// Smart Speed's experiment (2026-12-10): shortens a silence by taking its samples out in the tap, in place of
/// changing `AVPlayer`'s rate, which cost a gap of about 0.2 s each time on the owner's iPhone
/// (`docs/iphone/native-audio.md`).
///
/// For each buffer the tap was given, it asks for more source than that, and drops as much of a long silence as it
/// got: the buffer stays full, and a frame is dropped only once the one in its place is in hand. Apple's header does
/// not say whether a tap may ask for source more than once in a callback, nor what the player's clock makes of it:
/// this is what the experiment is for. The player counts the frames it was given, so what is heard runs ahead of
/// `currentTime` by what was dropped (`driftSeconds`) until its pipeline starts again; this build does not correct it.
///
/// After `prepare`, `trim` makes no allocation, takes no lock and logs nothing, so it is safe on the tap's real-time
/// thread. Needs no MediaToolbox: the tap passes in how to pull more source, so `AppTests` runs it on macOS.
final class SilenceTrimmer {
    /// Whether Smart Speed trims silences in the tap. Off, it changes the rate as before (`SmartSpeedRatePolicy`);
    /// on, the tap reports no transitions, so that path stays in the code, idle.
    static let isOn = true

    /// Silence and speech are judged over windows this long, in seconds of media; a shorter last one stands alone.
    static let windowSeconds: Double = 0.020
    /// Real seconds of a silence always kept before any of it is dropped, so a pause still sounds like one.
    static let headWallSeconds: Double = 0.20
    /// Seconds of media at the end of a silence kept as they were, to lead into whatever follows. At most half of
    /// the silence in a buffer, so a buffer of a few tens of milliseconds can still be trimmed.
    static let guardSeconds: Double = 0.020
    /// An extra pull of less than this, in seconds of media, is not made. Small, as a Mac's `AVAssetReader` gave the
    /// tap buffers of `512` frames at 48 kHz (`10.7 ms`), which `0.010` left no room to trim.
    static let smallestPullSeconds: Double = 0.002
    /// Seconds of media over which the samples after a cut move from the last one before it.
    static let junctionSeconds: Double = 0.005
    /// Extra source per buffer, in frames for each frame of the buffer: silence plays at up to three times.
    static let extraSourcePerFrame = 2
    static let maxPullsPerBuffer = 4
    /// Extra pulls in a row that gave no frames after which trimming stops until the pipeline starts again.
    static let failuresBeforeGivingUp = 8
    /// The experiment's limit on how far what is heard may run ahead of the player's clock, in seconds of media.
    /// Positions are not corrected in this build, and a pause replays all of it.
    static let driftCapSeconds: Double = 20

    private static let timeEpsilon: Double = 1e-9

    /// What one extra pull of source gave.
    struct Pulled: Equatable {
        /// Frames written to the buffers it was given; none if it failed.
        var frames: Int
        var failed = false
        /// What it gave does not go on from where the source before it ended, so pulls don't move the source on:
        /// none of it is used, and trimming stops until the pipeline starts again.
        var isOutOfPlace = false
        /// `kMTAudioProcessingTapFlag_StartOfStream`: the source starts again from somewhere else.
        var startsStream = false
        /// `kMTAudioProcessingTapFlag_EndOfStream`.
        var endsStream = false
    }

    /// What trimming one buffer did.
    struct Outcome: Equatable {
        var droppedFrames = 0
        var pulls = 0
        /// Extra pulls that failed, or gave less than was asked for.
        var shortPulls = 0
        /// Trimming stopped after this buffer, as too many pulls in a row failed.
        var gaveUp = false
        /// A silence was not trimmed, as `driftCapSeconds` had been dropped.
        var capped = false
        var startedStream = false
        var endedStream = false
    }

    private(set) var channelCount = 0
    private(set) var maxFrames = 0
    private(set) var sampleRate: Double = 0
    /// `channelCount * maxFrames` floats each: the buffer as it will be output, and what an extra pull gives.
    private var held: UnsafeMutablePointer<Float>?
    private var pulled: UnsafeMutablePointer<Float>?
    /// The last sample of each channel's last output, for a cut at the start of the next buffer.
    private var lastSamples: UnsafeMutablePointer<Float>?
    private var hasLastSamples = false
    private var pullList: UnsafeMutableAudioBufferListPointer?
    /// Whether the last window was silent: a level between the thresholds keeps it as it was.
    private var isSilent = false
    /// Seconds of media of the silence so far, dropped frames included.
    private var silenceSeconds: Double = 0
    private var failuresInARow = 0
    private(set) var hasGivenUp = false
    /// Frames dropped since the player's pipeline last started again.
    private(set) var driftFrames = 0

    var driftSeconds: Double { sampleRate > 0 ? Double(driftFrames) / sampleRate : 0 }

    init() {}

    deinit {
        tearDown()
    }

    /// Makes the buffers for up to `maxFrames` frames a callback, and starts again. Not on the real-time thread.
    func prepare(channelCount: Int, maxFrames: Int, sampleRate: Double) {
        tearDown()
        guard channelCount > 0, maxFrames > 0, sampleRate.isFinite, sampleRate > 0 else { return }
        let count = channelCount * maxFrames
        let held = UnsafeMutablePointer<Float>.allocate(capacity: count)
        held.initialize(repeating: 0, count: count)
        let pulled = UnsafeMutablePointer<Float>.allocate(capacity: count)
        pulled.initialize(repeating: 0, count: count)
        let lastSamples = UnsafeMutablePointer<Float>.allocate(capacity: channelCount)
        lastSamples.initialize(repeating: 0, count: channelCount)
        self.held = held
        self.pulled = pulled
        self.lastSamples = lastSamples
        pullList = AudioBufferList.allocate(maximumBuffers: channelCount)
        self.channelCount = channelCount
        self.maxFrames = maxFrames
        self.sampleRate = sampleRate
        restart()
    }

    /// Frees the buffers. Safe to call repeatedly. Not on the real-time thread.
    func tearDown() {
        if let held {
            held.deinitialize(count: channelCount * maxFrames)
            held.deallocate()
            self.held = nil
        }
        if let pulled {
            pulled.deinitialize(count: channelCount * maxFrames)
            pulled.deallocate()
            self.pulled = nil
        }
        if let lastSamples {
            lastSamples.deinitialize(count: channelCount)
            lastSamples.deallocate()
            self.lastSamples = nil
        }
        if let pullList {
            free(pullList.unsafeMutablePointer)
            self.pullList = nil
        }
        channelCount = 0
        maxFrames = 0
        sampleRate = 0
        restart()
    }

    /// Forgets the silence so far and the last samples output, as Smart Speed's state is reset (a pause, move, speed
    /// change, or Smart Speed switched on or off). Keeps the drift: a reset alone does not restart the player's
    /// pipeline.
    func reset() {
        isSilent = false
        silenceSeconds = 0
        hasLastSamples = false
    }

    /// The player's pipeline starts again (`StartOfStream`, or the tap is prepared): its clock counts from where it
    /// starts, so nothing dropped before counts any more, and pulls may be tried again.
    func restart() {
        reset()
        driftFrames = 0
        failuresInARow = 0
        hasGivenUp = false
    }

    /// The source went back to before what an extra pull gave: pulls don't move it on, so nothing was really dropped.
    /// Trimming stops until the pipeline starts again.
    func sourceWentBack() {
        driftFrames = 0
        hasGivenUp = true
    }

    /// Trims the silence at the end of the `frames` frames that `bufferList` holds, in place, pulling more source with
    /// `pull` (into the buffer list it is given, for up to the frames it is given). The buffer is left as it was unless
    /// a pull was made; it is always `frames` long.
    func trim(
        bufferList: UnsafeMutablePointer<AudioBufferList>,
        frames: Int,
        baseSpeed: Float,
        pull: (_ into: UnsafeMutablePointer<AudioBufferList>, _ frames: Int) -> Pulled
    ) -> Outcome {
        var outcome = Outcome()
        guard frames > 0, frames <= maxFrames, let held, let pulled, let pullList, let lastSamples else {
            return outcome
        }
        let floatSize = MemoryLayout<Float>.size
        let output = UnsafeMutableAudioBufferListPointer(bufferList)
        guard output.count == channelCount else { return outcome }
        for ch in 0..<channelCount {
            let buffer = output[ch]
            guard let data = buffer.mData, buffer.mNumberChannels == 1,
                  Int(buffer.mDataByteSize) >= frames * floatSize else { return outcome }
            memcpy(held.advanced(by: ch * maxFrames), data, frames * floatSize)
        }

        let speed = baseSpeed.isFinite && baseSpeed > 0 ? Double(baseSpeed) : 1
        let head = Self.headWallSeconds * speed
        let classified = classify(from: 0, count: frames, head: head, runStart: nil)
        defer { keepLastSamples(frames: frames, into: lastSamples, from: held) }

        guard let cut = classified.runStart else { return outcome }
        let run = frames - cut
        let guardFrames = min(toFrames(Self.guardSeconds), run / 2)
        let smallest = max(1, toFrames(Self.smallestPullSeconds))
        guard run - guardFrames >= smallest, !hasGivenUp else { return outcome }
        let capFrames = toFrames(Self.driftCapSeconds)
        guard driftFrames < capFrames else {
            outcome.capped = true
            return outcome
        }

        var budget = min(Self.extraSourcePerFrame * frames, capFrames - driftFrames)
        while outcome.pulls < Self.maxPullsPerBuffer {
            let wanted = min(run - guardFrames, budget)
            guard wanted >= smallest else { break }
            for ch in 0..<channelCount {
                pullList[ch] = AudioBuffer(
                    mNumberChannels: 1,
                    mDataByteSize: UInt32(wanted * floatSize),
                    mData: UnsafeMutableRawPointer(pulled.advanced(by: ch * maxFrames))
                )
            }
            let result = pull(pullList.unsafeMutablePointer, wanted)
            outcome.pulls += 1
            var got = result.failed || result.isOutOfPlace ? 0 : min(max(result.frames, 0), wanted)
            // Read from where the pull says it put them, and only if it says it filled enough.
            for ch in 0..<channelCount where got > 0 {
                let buffer = pullList[ch]
                if buffer.mData == nil || Int(buffer.mDataByteSize) < got * floatSize { got = 0 }
            }

            var isSpeechNext = false
            if got > 0 {
                // Drop the oldest `got` frames of the silence, and put what was pulled after the rest.
                let kept = frames - cut - got
                for ch in 0..<channelCount {
                    guard let source = pullList[ch].mData else { continue }
                    let channel = held.advanced(by: ch * maxFrames)
                    memmove(channel.advanced(by: cut), channel.advanced(by: cut + got), kept * floatSize)
                    memcpy(channel.advanced(by: frames - got), source, got * floatSize)
                }
                outcome.droppedFrames += got
                budget -= got
                isSpeechNext = !classify(from: frames - got, count: got, head: head, runStart: cut).isAllDroppable
            }

            let isShort = result.failed || got < wanted
            if isShort { outcome.shortPulls += 1 }
            // A pull that gave some frames, if fewer than asked, still trims: only ones that gave none count here.
            if got == 0 {
                failuresInARow += 1
                if failuresInARow >= Self.failuresBeforeGivingUp || result.isOutOfPlace, !hasGivenUp {
                    hasGivenUp = true
                    outcome.gaveUp = true
                }
            } else {
                failuresInARow = 0
            }
            if result.startsStream { outcome.startedStream = true }
            if result.endsStream { outcome.endedStream = true }
            // One cut a buffer: stop at what is not silence, at the end of the source, or once a pull falls short.
            if isSpeechNext || isShort || result.startsStream || result.endsStream { break }
        }

        guard outcome.pulls > 0 else { return outcome }
        if outcome.droppedFrames > 0 { smoothCut(at: cut, frames: frames, held: held, lastSamples: lastSamples) }
        // A pull may have reused the memory the buffer was lent in: write all of it back.
        for ch in 0..<channelCount {
            guard let data = output[ch].mData else { continue }
            memcpy(data, held.advanced(by: ch * maxFrames), frames * floatSize)
        }
        if outcome.startedStream {
            // What was pulled is from where the pipeline starts again.
            restart()
        } else {
            driftFrames += outcome.droppedFrames
        }
        return outcome
    }

    private func toFrames(_ seconds: Double) -> Int {
        Int((seconds * sampleRate).rounded())
    }

    /// Judges `count` frames of `held` from `start` window by window, carrying the silence on. Returns where the
    /// droppable silence that ends them begins (`runStart` if it goes on from before them), and whether every window
    /// was droppable: silent, after `head` seconds of silence.
    private func classify(from start: Int, count: Int, head: Double, runStart: Int?) -> (
        runStart: Int?, isAllDroppable: Bool
    ) {
        let window = max(1, toFrames(Self.windowSeconds))
        var runStart = runStart
        var isAllDroppable = true
        var offset = start
        let end = start + count
        while offset < end {
            let length = min(window, end - offset)
            let dbfs = windowDb(offset: offset, count: length)
            if dbfs.isNaN || dbfs > SmartSpeedController.speechThresholdDb {
                isSilent = false
            } else if dbfs < SmartSpeedController.silenceThresholdDb {
                isSilent = true
            }
            let isDroppable = isSilent && silenceSeconds + Self.timeEpsilon >= head
            if isSilent {
                silenceSeconds += Double(length) / sampleRate
            } else {
                silenceSeconds = 0
            }
            if isDroppable {
                if runStart == nil { runStart = offset }
            } else {
                runStart = nil
                isAllDroppable = false
            }
            offset += length
        }
        return (runStart, isAllDroppable)
    }

    /// The level of `count` frames of `held` from `offset`, over every channel, in dBFS (`SmartSpeedController.rmsDb`).
    private func windowDb(offset: Int, count: Int) -> Double {
        guard let held, channelCount > 0 else { return .nan }
        var meanSquare = 0.0
        for ch in 0..<channelCount {
            let samples = UnsafeBufferPointer(start: held.advanced(by: ch * maxFrames + offset), count: count)
            let dbfs = SmartSpeedController.rmsDb(samples: samples)
            guard !dbfs.isNaN else { return .nan }
            meanSquare += pow(10, dbfs / 10)
        }
        return 10 * log10(meanSquare / Double(channelCount))
    }

    /// Moves the first `junctionSeconds` after the cut from the sample before it, per channel, so the cut does not
    /// click: the step there is at most `1 / ramp` of what it was.
    private func smoothCut(
        at cut: Int,
        frames: Int,
        held: UnsafeMutablePointer<Float>,
        lastSamples: UnsafeMutablePointer<Float>
    ) {
        let ramp = min(max(1, toFrames(Self.junctionSeconds)), frames - cut)
        guard ramp > 0 else { return }
        for ch in 0..<channelCount {
            let channel = held.advanced(by: ch * maxFrames)
            let previous: Float
            if cut > 0 {
                previous = channel[cut - 1]
            } else if hasLastSamples {
                previous = lastSamples[ch]
            } else {
                continue
            }
            for i in 0..<ramp {
                let sample = channel[cut + i]
                channel[cut + i] = previous + (sample - previous) * Float(i + 1) / Float(ramp)
            }
        }
    }

    private func keepLastSamples(
        frames: Int,
        into lastSamples: UnsafeMutablePointer<Float>,
        from held: UnsafeMutablePointer<Float>
    ) {
        for ch in 0..<channelCount {
            lastSamples[ch] = held[ch * maxFrames + frames - 1]
        }
        hasLastSamples = true
    }
}
