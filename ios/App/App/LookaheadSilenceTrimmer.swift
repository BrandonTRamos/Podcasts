import Foundation

/// A contiguous block of trimmed non-interleaved 32-bit float PCM output emitted by `LookaheadSilenceTrimmer`,
/// paired with exact source-to-output frame mapping metadata for `RenderTimelineMap` and stretch telemetry.
///
/// Every `TrimmedPCMBlock` represents a single contiguous span of the original source timeline
/// `[mediaStartFrame, mediaStartFrame + frameCount)` (with any silence cut occurring immediately before
/// `mediaStartFrame` and smoothly crossfaded into the start of the block), so linear interpolation in
/// `RenderTimelineMap` stays exact to the sample with zero drift.
struct TrimmedPCMBlock: Equatable, Sendable {
    var channels: [[Float]]
    let format: PCMFormat
    /// Exact source media frame index corresponding to output sample `0`.
    let mediaStartFrame: Int64
    /// Total source frames accounted for by this block (`Int64(frameCount) + trimmedFrames`).
    var sourceFramesConsumed: Int64 { Int64(frameCount) + trimmedFrames }
    /// Number of excess silent source frames removed immediately before (or at EOF after) this block.
    let trimmedFrames: Int64
    /// Number of silence cuts performed for this emission (`0` or `1`).
    var cutCount: Int { trimmedFrames > 0 ? 1 : 0 }

    var frameCount: Int { channels.first?.count ?? 0 }
    var mediaEndFrame: Int64 { mediaStartFrame + Int64(frameCount) }

    static func passthrough(_ chunk: PCMChunk) -> TrimmedPCMBlock {
        TrimmedPCMBlock(channels: chunk.channels, format: chunk.format, mediaStartFrame: chunk.mediaStartFrame, trimmedFrames: 0)
    }
}

/// Pure-Swift lookahead PCM silence trimmer operating on non-interleaved 32-bit float PCM chunks.
///
/// Compiles on both macOS (`AppTests`) and iOS (`App`) with zero `UIKit`, `Capacitor`, or `AVAudioSession` imports.
/// Runs strictly on the background serial decode queue (never on Core Audio's real-time IO thread and never on the
/// main actor).
///
/// Behavior:
/// - Classifies audio in `20 ms` windows via `vDSP_rmsqv` across all channels using hysteresis
///   (`< -40 dBFS` silence entry, `> -35 dBFS` speech exit).
/// - Preserves `200 ms × baseSpeed` of head silence at the start of every pause so conversational pacing stays natural.
/// - Preserves a `20 ms` pre-speech guard immediately before speech onset so the first syllable is never clipped.
/// - Holds a bounded lookahead window during pauses so short natural pauses (`<= head + guard`) pass through
///   bit-identically untouched, while sustained silences drop excess middle frames with no artificial drift cap.
/// - Blends every cut boundary across all channels with an `8 ms` raised-cosine crossfade (`5 ms`–`10 ms` range)
///   using the tail of the kept head and the silent frames immediately preceding the pre-speech guard.
/// - Emits exact source-to-output mapping metadata and flushes remaining lookahead/tail frames cleanly at EOF.
final class LookaheadSilenceTrimmer {
    /// Analysis window duration in seconds of media (`20 ms`).
    static let windowSeconds: Double = 0.020
    /// Real (wall-clock) seconds of silence kept at the start of every pause (`200 ms × baseSpeed` of media).
    static let headWallSeconds: Double = 0.200
    /// Seconds of media preserved untouched immediately before speech onset (`20 ms`).
    static let preSpeechGuardSeconds: Double = 0.020
    /// Crossfade duration across every cut boundary (`8 ms`, within the spec's `5 ms`–`10 ms` range).
    static let crossfadeSeconds: Double = 0.008
    static let silenceThresholdDb: Double = SmartSpeedController.silenceThresholdDb
    static let speechThresholdDb: Double = SmartSpeedController.speechThresholdDb

    let format: PCMFormat
    private let channelCount: Int
    private let sampleRate: Double
    private let windowFrames: Int
    private let guardFrames: Int

    private(set) var baseSpeed: Float

    /// Staging buffer for arbitrary incoming chunk sizes so analysis always runs in `20 ms` windows.
    private var analysisChannels: [[Float]]
    private var analysisReadOffset: Int = 0
    private var analysisStartFrame: Int64 = 0

    /// The most recent silent frames stay in the analysis buffer. During a short
    /// pause we retain all of them. Once the head is committed only the fade
    /// and guard are needed, regardless of how long the pause lasts.
    private var heldFrames = 0
    private var fadeOut: [[Float]] = []
    private var fadeStart: Int64 = 0
    private var gains: [(out: Float, in: Float)] = []

    private static let compactionThreshold = 4096

    init(format: PCMFormat, baseSpeed: Float = 1.0) {
        self.format = format
        self.channelCount = max(Int(format.channelCount), 1)
        self.sampleRate = format.sampleRate.isFinite && format.sampleRate > 0 ? format.sampleRate : 48_000
        self.windowFrames = max(1, Int((Self.windowSeconds * self.sampleRate).rounded()))
        self.guardFrames = max(1, Int((Self.preSpeechGuardSeconds * self.sampleRate).rounded()))
        self.baseSpeed = (baseSpeed.isFinite && baseSpeed > 0) ? baseSpeed : 1.0
        self.analysisChannels = Array(repeating: [], count: self.channelCount)
    }

    /// Head silence frames kept at the start of every pause (`200 ms × baseSpeed`).
    var headFrames: Int {
        max(1, Int((Self.headWallSeconds * Double(baseSpeed) * sampleRate).rounded()))
    }

    /// Crossfade length in frames (`8 ms`, clamped to fit inside half of `headFrames` and `guardFrames`).
    var fadeFrames: Int {
        let desired = max(1, Int((Self.crossfadeSeconds * sampleRate).rounded()))
        return max(1, min(desired, max(1, headFrames / 2), max(1, guardFrames / 2)))
    }

    /// Updates the listener's base speed so subsequent pause heads scale to `200 ms × baseSpeed`.
    func setBaseSpeed(_ speed: Float) {
        guard speed.isFinite, speed > 0 else { return }
        baseSpeed = speed
    }

    /// Clears all buffered lookahead audio and silence classification state (e.g. on seek, flush, or episode switch).
    func reset() {
        for ch in 0..<channelCount {
            analysisChannels[ch].removeAll(keepingCapacity: true)
        }
        analysisReadOffset = 0
        analysisStartFrame = 0
        heldFrames = 0
        fadeOut = []
        fadeStart = 0
    }

    /// Accept arbitrary chunk sizes and carry incomplete analysis windows into the next call.
    func process(_ chunk: PCMChunk) -> [TrimmedPCMBlock] {
        let frames = chunk.frameCount
        guard chunk.format == format, chunk.channels.count == channelCount, frames > 0,
              chunk.channels.allSatisfy({ $0.count == frames }) else { return [] }

        if chunk.mediaStartFrame != analysisStartFrame + Int64(availableAnalysisFrames) {
            // A seek or discontinuity must never join audio across the gap.
            reset()
            analysisStartFrame = chunk.mediaStartFrame
        }
        for ch in 0..<channelCount {
            analysisChannels[ch].append(contentsOf: chunk.channels[ch])
        }

        return consumeWindows(atEnd: false)
    }

    /// At true EOF classify the last partial window too. It may contain the first
    /// speech after a long pause.
    func flush() -> [TrimmedPCMBlock] {
        let output = consumeWindows(atEnd: true)
        reset()
        return output
    }

    private var availableAnalysisFrames: Int { analysisChannels[0].count - analysisReadOffset }

    private func consumeWindows(atEnd: Bool) -> [TrimmedPCMBlock] {
        var output: [TrimmedPCMBlock] = []
        var speechStart = analysisReadOffset
        // Emit adjacent speech windows in one copy.
        func emitSpeech() {
            guard speechStart < analysisReadOffset else { return }
            let start = analysisStartFrame - Int64(analysisReadOffset - speechStart)
            emit(analysisChannels, range: speechStart..<analysisReadOffset, at: start, into: &output)
        }

        while availableAnalysisFrames >= (atEnd ? 1 : windowFrames) {
            let count = min(availableAnalysisFrames, windowFrames)
            let range = analysisReadOffset..<(analysisReadOffset + count)
            let db = SmartSpeedController.rmsDb(channels: analysisChannels, offset: analysisReadOffset, count: count)
            // Stay in the previous state between the thresholds. NaN always passes through.
            if db < Self.silenceThresholdDb || (heldFrames > 0 && db <= Self.speechThresholdDb) {
                emitSpeech()
                bufferSilence(range, into: &output)
                speechStart = range.upperBound
            } else if heldFrames > 0 {
                finishPause(atEnd: false, into: &output)
            }
            analysisReadOffset = range.upperBound
            analysisStartFrame += Int64(count)
        }
        emitSpeech()
        if atEnd && heldFrames > 0 { finishPause(atEnd: true, into: &output) }
        // Keep both the tail of the pause and the next incomplete analysis window.
        let discard = analysisReadOffset - heldFrames
        if discard >= Self.compactionThreshold || discard == analysisChannels[0].count {
            for ch in analysisChannels.indices { analysisChannels[ch].removeFirst(discard) }
            analysisReadOffset -= discard
        }
        return output
    }

    private func bufferSilence(_ range: Range<Int>, into output: inout [TrimmedPCMBlock]) {
        // After a cut, advancing the read offset slides the held window forward
        // without copying discarded frames into a second buffer.
        guard fadeOut.isEmpty else { return }
        heldFrames += range.count
        let head = headFrames
        guard heldFrames > head + guardFrames else { return }

        // Freeze the head length at the moment the cut starts. The listener can
        // change speed while we are waiting for speech to resume.
        let first = range.upperBound - heldFrames
        let start = analysisStartFrame - Int64(range.lowerBound - first)
        let fade = fadeFrames
        let body = head - fade
        emit(analysisChannels, range: first..<(first + body), at: start, into: &output)
        fadeOut = analysisChannels.map { Array($0[(first + body)..<(first + head)]) }
        fadeStart = start + Int64(body)
        heldFrames = guardFrames + fade
    }

    private func finishPause(atEnd: Bool, into output: inout [TrimmedPCMBlock]) {
        let first = analysisReadOffset - heldFrames
        let start = analysisStartFrame - Int64(heldFrames)
        if fadeOut.isEmpty {
            // A short pause passes through bit for bit.
            emit(analysisChannels, range: first..<analysisReadOffset, at: start, into: &output)
        } else {
            // The distance between the two fade starts is exactly the discarded
            // middle, independent of how often the sliding buffer was compacted.
            let fade = fadeOut[0].count
            let dropped = start - fadeStart
            if gains.count != fade {
                gains = (0..<fade).map { i in
                    let cosine = cos(Double.pi * ((Double(i) + 0.5) / Double(fade)))
                    return (Float(0.5 * (1.0 + cosine)), Float(0.5 * (1.0 - cosine)))
                }
            }
            // Mix one channel at a time so the output array stays uniquely owned.
            let weights = gains
            func blend(_ tail: inout [Float], with samples: [Float]) {
                for i in tail.indices {
                    let a = tail[i] * weights[i].out
                    tail[i] = atEnd ? a : a + samples[first + i] * weights[i].in
                }
                if !atEnd { tail.append(contentsOf: samples[(first + fade)..<analysisReadOffset]) }
            }
            for ch in 0..<channelCount { blend(&fadeOut[ch], with: analysisChannels[ch]) }

            // With no speech after this pause, fade to zero and drop the guard too.
            let trimmed = atEnd ? dropped + Int64(guardFrames) : dropped
            emit(fadeOut, at: atEnd ? fadeStart : start, trimmed: trimmed, into: &output)
            fadeOut = []
        }
        heldFrames = 0
    }

    /// Append contiguous samples directly to the output buffer. A cut always
    /// starts a separate block so the render-to-media timeline stays exact.
    private func emit(
        _ channels: [[Float]], range: Range<Int>? = nil, at start: Int64,
        trimmed: Int64 = 0, into output: inout [TrimmedPCMBlock]
    ) {
        let frames = range ?? channels[0].indices
        guard !frames.isEmpty else { return }
        if trimmed == 0, let last = output.indices.last, output[last].mediaEndFrame == start {
            for ch in 0..<channelCount {
                output[last].channels[ch].append(contentsOf: channels[ch][frames])
            }
        } else {
            let samples = frames == channels[0].indices ? channels : channels.map { Array($0[frames]) }
            output.append(TrimmedPCMBlock(channels: samples, format: format, mediaStartFrame: start, trimmedFrames: trimmed))
        }
    }
}
