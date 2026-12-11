import Accelerate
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
    let sourceFramesConsumed: Int64
    /// Number of excess silent source frames removed immediately before (or at EOF after) this block.
    let trimmedFrames: Int64
    /// Number of silence cuts performed for this emission (`0` or `1`).
    let cutCount: Int

    var frameCount: Int { channels.first?.count ?? 0 }
    var mediaEndFrame: Int64 { mediaStartFrame + Int64(frameCount) }

    static func passthrough(_ chunk: PCMChunk) -> TrimmedPCMBlock {
        TrimmedPCMBlock(
            channels: chunk.channels,
            format: chunk.format,
            mediaStartFrame: chunk.mediaStartFrame,
            sourceFramesConsumed: Int64(chunk.frameCount),
            trimmedFrames: 0,
            cutCount: 0
        )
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
    /// Nominal lookahead window budget in seconds (`~0.5 s`–`1.0 s`).
    static let lookaheadSeconds: Double = 0.750

    static let silenceThresholdDb: Double = SmartSpeedController.silenceThresholdDb
    static let speechThresholdDb: Double = SmartSpeedController.speechThresholdDb

    private enum SilenceMode {
        case none
        /// Accumulating a pause whose length has not yet exceeded `head + guard`.
        case accumulating
        /// Sustained silence confirmed: `headBody` already emitted, `fadeOutTail` saved, excess middle frames
        /// being dropped while retaining the latest `guard + fade` silent frames in `tailRing`.
        case cutting
    }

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
    private var hasStartFrame: Bool = false

    /// Hysteresis classification state across consecutive `20 ms` windows.
    private var isInSilence: Bool = false
    private var silenceMode: SilenceMode = .none

    /// Buffered silent samples while in `.accumulating` mode (`<= head + guard`).
    private var pendingSilenceChannels: [[Float]]
    private var pendingSilenceStartFrame: Int64 = 0

    /// Saved crossfade tail from the end of kept head silence while in `.cutting` mode (`activeFadeFrames` long).
    private var fadeOutTail: [[Float]]
    private var fadeOutStartFrame: Int64 = 0
    private var activeFadeFrames: Int = 0

    /// Sliding buffer of the most recent `guardFrames + activeFadeFrames` silent samples while in `.cutting` mode.
    private var tailRingChannels: [[Float]]
    private var tailRingReadOffset: Int = 0
    private var tailRingEndFrame: Int64 = 0
    private var droppedSinceCutStart: Int64 = 0

    private static let compactionThreshold = 4096

    init(format: PCMFormat, baseSpeed: Float = 1.0) {
        self.format = format
        self.channelCount = max(Int(format.channelCount), 1)
        self.sampleRate = format.sampleRate.isFinite && format.sampleRate > 0 ? format.sampleRate : 48_000
        self.windowFrames = max(1, Int((Self.windowSeconds * self.sampleRate).rounded()))
        self.guardFrames = max(1, Int((Self.preSpeechGuardSeconds * self.sampleRate).rounded()))
        self.baseSpeed = (baseSpeed.isFinite && baseSpeed > 0) ? baseSpeed : 1.0
        self.analysisChannels = Array(repeating: [], count: self.channelCount)
        self.pendingSilenceChannels = Array(repeating: [], count: self.channelCount)
        self.fadeOutTail = Array(repeating: [], count: self.channelCount)
        self.tailRingChannels = Array(repeating: [], count: self.channelCount)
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
            pendingSilenceChannels[ch].removeAll(keepingCapacity: true)
            fadeOutTail[ch].removeAll(keepingCapacity: true)
            tailRingChannels[ch].removeAll(keepingCapacity: true)
        }
        analysisReadOffset = 0
        analysisStartFrame = 0
        hasStartFrame = false
        isInSilence = false
        silenceMode = .none
        pendingSilenceStartFrame = 0
        fadeOutStartFrame = 0
        activeFadeFrames = 0
        tailRingReadOffset = 0
        tailRingEndFrame = 0
        droppedSinceCutStart = 0
    }

    /// Feeds one decoded non-interleaved Float32 PCM chunk into the lookahead trimmer and returns any
    /// emitted output blocks (empty while accumulating a lookahead pause or dropping excess silence).
    func process(_ chunk: PCMChunk) -> [TrimmedPCMBlock] {
        guard chunk.format == format,
              chunk.channels.count == channelCount,
              chunk.frameCount > 0 else {
            return []
        }
        let incomingFrames = chunk.frameCount
        for ch in 0..<channelCount where chunk.channels[ch].count != incomingFrames {
            return []
        }

        if !hasStartFrame {
            analysisStartFrame = chunk.mediaStartFrame
            hasStartFrame = true
        } else {
            let expectedNext = analysisStartFrame + Int64(availableAnalysisFrames)
            if chunk.mediaStartFrame != expectedNext {
                // Unexpected timeline discontinuity: reset staging cleanly to the new source frame.
                reset()
                analysisStartFrame = chunk.mediaStartFrame
                hasStartFrame = true
            }
        }

        for ch in 0..<channelCount {
            analysisChannels[ch].append(contentsOf: chunk.channels[ch])
        }

        var output: [TrimmedPCMBlock] = []
        while availableAnalysisFrames >= windowFrames {
            let startFrame = analysisStartFrame
            let offset = analysisReadOffset
            let dbfs = windowRmsDb(offset: offset, count: windowFrames)
            classifyAndConsumeWindow(
                offset: offset,
                count: windowFrames,
                mediaStartFrame: startFrame,
                dbfs: dbfs,
                into: &output
            )
            analysisReadOffset += windowFrames
            analysisStartFrame += Int64(windowFrames)
        }
        compactAnalysisIfNeeded()
        return output
    }

    /// Flushes any remaining partial analysis window and buffered lookahead/tail frames at true EOF.
    func flush() -> [TrimmedPCMBlock] {
        var output: [TrimmedPCMBlock] = []

        // Classify any trailing partial (< 20 ms) window so zero trailing speech frames are lost.
        let remaining = availableAnalysisFrames
        if remaining > 0 {
            let startFrame = analysisStartFrame
            let offset = analysisReadOffset
            let dbfs = windowRmsDb(offset: offset, count: remaining)
            classifyAndConsumeWindow(
                offset: offset,
                count: remaining,
                mediaStartFrame: startFrame,
                dbfs: dbfs,
                into: &output
            )
            analysisReadOffset += remaining
            analysisStartFrame += Int64(remaining)
        }

        // Finalize any buffered silence at EOF.
        switch silenceMode {
        case .none:
            break
        case .accumulating:
            let pendingCount = pendingSilenceChannels[0].count
            if pendingCount > 0 {
                appendOrCoalesce(
                    channels: pendingSilenceChannels,
                    mediaStartFrame: pendingSilenceStartFrame,
                    trimmedFrames: 0,
                    cutCount: 0,
                    into: &output
                )
            }
        case .cutting:
            // Trailing silence exceeded head + guard and no speech followed: emit the saved head fade-out
            // smoothly ramped to zero so EOF ends cleanly after `headFrames` of trailing silence, and account
            // for all remaining dropped trailing frames.
            let fade = activeFadeFrames
            let tailDropped = droppedSinceCutStart + Int64(guardFrames)
            if fade > 0 {
                var faded = Array(repeating: [Float](repeating: 0, count: fade), count: channelCount)
                for i in 0..<fade {
                    let t = (Double(i) + 0.5) / Double(fade)
                    let gain = Float(0.5 * (1.0 + cos(Double.pi * t)))
                    for ch in 0..<channelCount {
                        faded[ch][i] = fadeOutTail[ch][i] * gain
                    }
                }
                appendOrCoalesce(
                    channels: faded,
                    mediaStartFrame: fadeOutStartFrame,
                    trimmedFrames: tailDropped,
                    cutCount: 1,
                    into: &output
                )
            } else if tailDropped > 0 {
                output.append(
                    TrimmedPCMBlock(
                        channels: Array(repeating: [], count: channelCount),
                        format: format,
                        mediaStartFrame: fadeOutStartFrame,
                        sourceFramesConsumed: tailDropped,
                        trimmedFrames: tailDropped,
                        cutCount: 1
                    )
                )
            }
        }

        reset()
        return output
    }

    // MARK: - Window classification & silence state machine

    private var availableAnalysisFrames: Int {
        analysisChannels[0].count - analysisReadOffset
    }

    private var availableTailRingFrames: Int {
        tailRingChannels[0].count - tailRingReadOffset
    }

    private func classifyAndConsumeWindow(
        offset: Int,
        count: Int,
        mediaStartFrame: Int64,
        dbfs: Double,
        into output: inout [TrimmedPCMBlock]
    ) {
        if dbfs.isNaN || dbfs > Self.speechThresholdDb {
            isInSilence = false
        } else if dbfs < Self.silenceThresholdDb {
            isInSilence = true
        }

        if isInSilence {
            handleSilentWindow(offset: offset, count: count, mediaStartFrame: mediaStartFrame, into: &output)
        } else {
            handleSpeechWindow(offset: offset, count: count, mediaStartFrame: mediaStartFrame, into: &output)
        }
    }

    private func handleSilentWindow(
        offset: Int,
        count: Int,
        mediaStartFrame: Int64,
        into output: inout [TrimmedPCMBlock]
    ) {
        switch silenceMode {
        case .none:
            silenceMode = .accumulating
            pendingSilenceStartFrame = mediaStartFrame
            for ch in 0..<channelCount {
                pendingSilenceChannels[ch].removeAll(keepingCapacity: true)
                pendingSilenceChannels[ch].append(contentsOf: analysisChannels[ch][offset..<(offset + count)])
            }
            maybeTransitionToCutting(into: &output)

        case .accumulating:
            for ch in 0..<channelCount {
                pendingSilenceChannels[ch].append(contentsOf: analysisChannels[ch][offset..<(offset + count)])
            }
            maybeTransitionToCutting(into: &output)

        case .cutting:
            let keepCount = guardFrames + activeFadeFrames
            for ch in 0..<channelCount {
                tailRingChannels[ch].append(contentsOf: analysisChannels[ch][offset..<(offset + count)])
            }
            let excess = availableTailRingFrames - keepCount
            if excess > 0 {
                tailRingReadOffset += excess
                droppedSinceCutStart += Int64(excess)
            }
            tailRingEndFrame = mediaStartFrame + Int64(count)
            compactTailRingIfNeeded()
        }
    }

    private func maybeTransitionToCutting(into output: inout [TrimmedPCMBlock]) {
        let head = headFrames
        let keepTotal = head + guardFrames
        let pendingCount = pendingSilenceChannels[0].count
        guard pendingCount > keepTotal else { return }

        let fade = fadeFrames
        let headBodyCount = max(0, head - fade)
        let tailKeepCount = guardFrames + fade

        // 1. Emit the untouched head body `[0 ..< headBodyCount)`.
        if headBodyCount > 0 {
            var body = Array(repeating: [Float](), count: channelCount)
            for ch in 0..<channelCount {
                body[ch] = Array(pendingSilenceChannels[ch][0..<headBodyCount])
            }
            appendOrCoalesce(
                channels: body,
                mediaStartFrame: pendingSilenceStartFrame,
                trimmedFrames: 0,
                cutCount: 0,
                into: &output
            )
        }

        // 2. Save the fade-out tail `[headBodyCount ..< head)` (`fade` frames) for blending across the splice.
        activeFadeFrames = head - headBodyCount
        fadeOutStartFrame = pendingSilenceStartFrame + Int64(headBodyCount)
        for ch in 0..<channelCount {
            fadeOutTail[ch] = Array(pendingSilenceChannels[ch][headBodyCount..<head])
        }

        // 3. Seed the sliding tail ring with the last `guard + fade` frames of pending silence.
        let tailStart = pendingCount - tailKeepCount
        tailRingReadOffset = 0
        for ch in 0..<channelCount {
            tailRingChannels[ch] = Array(pendingSilenceChannels[ch][tailStart..<pendingCount])
            pendingSilenceChannels[ch].removeAll(keepingCapacity: true)
        }
        tailRingEndFrame = pendingSilenceStartFrame + Int64(pendingCount)
        droppedSinceCutStart = Int64(pendingCount - keepTotal)
        silenceMode = .cutting
    }

    private func handleSpeechWindow(
        offset: Int,
        count: Int,
        mediaStartFrame: Int64,
        into output: inout [TrimmedPCMBlock]
    ) {
        switch silenceMode {
        case .none:
            break

        case .accumulating:
            // Brief natural pause (<= head + guard): emit completely untouched.
            if pendingSilenceChannels[0].count > 0 {
                appendOrCoalesce(
                    channels: pendingSilenceChannels,
                    mediaStartFrame: pendingSilenceStartFrame,
                    trimmedFrames: 0,
                    cutCount: 0,
                    into: &output
                )
                for ch in 0..<channelCount {
                    pendingSilenceChannels[ch].removeAll(keepingCapacity: true)
                }
            }
            silenceMode = .none

        case .cutting:
            // Speech resumed after a sustained silence: cosine-crossfade `fadeOutTail` into the `activeFadeFrames`
            // preceding the `guardFrames` pre-speech guard, then emit `crossfade + guard` as a fresh post-cut block.
            let fade = activeFadeFrames
            let tailCount = availableTailRingFrames
            let spliceLength = tailCount // == fade + guardFrames
            var spliced = Array(repeating: [Float](repeating: 0, count: spliceLength), count: channelCount)
            let ringBase = tailRingReadOffset

            for i in 0..<min(fade, spliceLength) {
                let t = (Double(i) + 0.5) / Double(fade)
                let fadeIn = Float(0.5 * (1.0 - cos(Double.pi * t)))
                let fadeOut = Float(0.5 * (1.0 + cos(Double.pi * t)))
                for ch in 0..<channelCount {
                    let a = fadeOutTail[ch][i]
                    let b = tailRingChannels[ch][ringBase + i]
                    spliced[ch][i] = a * fadeOut + b * fadeIn
                }
            }
            if spliceLength > fade {
                for ch in 0..<channelCount {
                    for i in fade..<spliceLength {
                        spliced[ch][i] = tailRingChannels[ch][ringBase + i]
                    }
                }
            }

            let spliceStartFrame = tailRingEndFrame - Int64(spliceLength)
            let dropped = droppedSinceCutStart
            // Post-cut block starts a fresh timeline segment (do not coalesce across the cut boundary!).
            output.append(
                TrimmedPCMBlock(
                    channels: spliced,
                    format: format,
                    mediaStartFrame: spliceStartFrame,
                    sourceFramesConsumed: Int64(spliceLength) + dropped,
                    trimmedFrames: dropped,
                    cutCount: 1
                )
            )

            for ch in 0..<channelCount {
                fadeOutTail[ch].removeAll(keepingCapacity: true)
                tailRingChannels[ch].removeAll(keepingCapacity: true)
            }
            tailRingReadOffset = 0
            activeFadeFrames = 0
            droppedSinceCutStart = 0
            silenceMode = .none
        }

        // Emit the speech window untouched (coalesced onto the previous contiguous block when possible).
        var speech = Array(repeating: [Float](), count: channelCount)
        for ch in 0..<channelCount {
            speech[ch] = Array(analysisChannels[ch][offset..<(offset + count)])
        }
        appendOrCoalesce(
            channels: speech,
            mediaStartFrame: mediaStartFrame,
            trimmedFrames: 0,
            cutCount: 0,
            into: &output
        )
    }

    /// Appends `channels` onto the last emitted block if it is immediately contiguous on the source timeline
    /// and this emission introduces no new cut; otherwise starts a new `TrimmedPCMBlock`.
    private func appendOrCoalesce(
        channels: [[Float]],
        mediaStartFrame: Int64,
        trimmedFrames: Int64,
        cutCount: Int,
        into output: inout [TrimmedPCMBlock]
    ) {
        let frames = channels.first?.count ?? 0
        guard frames > 0 else { return }

        if trimmedFrames == 0, cutCount == 0,
           let lastIndex = output.indices.last,
           output[lastIndex].mediaEndFrame == mediaStartFrame {
            var updated = output[lastIndex]
            for ch in 0..<channelCount {
                updated.channels[ch].append(contentsOf: channels[ch])
            }
            output[lastIndex] = TrimmedPCMBlock(
                channels: updated.channels,
                format: format,
                mediaStartFrame: updated.mediaStartFrame,
                sourceFramesConsumed: updated.sourceFramesConsumed + Int64(frames),
                trimmedFrames: updated.trimmedFrames,
                cutCount: updated.cutCount
            )
            return
        }

        output.append(
            TrimmedPCMBlock(
                channels: channels,
                format: format,
                mediaStartFrame: mediaStartFrame,
                sourceFramesConsumed: Int64(frames) + trimmedFrames,
                trimmedFrames: trimmedFrames,
                cutCount: cutCount
            )
        )
    }

    // MARK: - vDSP RMS & buffer compaction

    private func windowRmsDb(offset: Int, count: Int) -> Double {
        guard count > 0, channelCount > 0 else { return -.infinity }
        var sumOfSquares = 0.0
        for ch in 0..<channelCount {
            let rms: Float = analysisChannels[ch].withUnsafeBufferPointer { buffer in
                guard let base = buffer.baseAddress else { return 0 }
                var value: Float = 0
                vDSP_rmsqv(base.advanced(by: offset), 1, &value, vDSP_Length(count))
                return value
            }
            guard rms.isFinite else { return 0.0 }
            sumOfSquares += Double(rms) * Double(rms)
        }
        let combined = sqrt(sumOfSquares / Double(channelCount))
        guard combined > 0 else { return -.infinity }
        return 20.0 * log10(combined)
    }

    private func compactAnalysisIfNeeded() {
        let count = analysisChannels[0].count
        if analysisReadOffset == count {
            for ch in 0..<channelCount {
                analysisChannels[ch].removeAll(keepingCapacity: true)
            }
            analysisReadOffset = 0
        } else if analysisReadOffset >= Self.compactionThreshold {
            for ch in 0..<channelCount {
                analysisChannels[ch].removeFirst(analysisReadOffset)
            }
            analysisReadOffset = 0
        }
    }

    private func compactTailRingIfNeeded() {
        let count = tailRingChannels[0].count
        if tailRingReadOffset >= Self.compactionThreshold || tailRingReadOffset == count {
            for ch in 0..<channelCount {
                tailRingChannels[ch].removeFirst(tailRingReadOffset)
            }
            tailRingReadOffset = 0
        }
    }
}
