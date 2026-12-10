import AVFoundation
import Foundation
import MediaToolbox
import Synchronization

/// Lock-free effect toggles, base speed, Smart Speed state, and reset token shared between the main actor
/// (`QueuePlayer`) and Core Audio's real-time `MTAudioProcessingTap` render thread.
final class AudioEffectsState: @unchecked Sendable {
    private let voiceBoostFlag = Atomic<Bool>(false)
    private let smartSpeedFlag = Atomic<Bool>(false)
    private let baseSpeedBits = Atomic<UInt32>(Float(1.0).bitPattern)
    private let playerBoostedFlag = Atomic<Bool>(false)
    private let analysedThroughBits = Atomic<UInt64>(Double.nan.bitPattern)
    private let rereadCounter = Atomic<UInt64>(0)
    private let prepareCounter = Atomic<UInt64>(0)
    private let resetGenerationCounter = Atomic<UInt64>(0)
    private let trimsSilenceFlag = Atomic<Bool>(SilenceTrimmer.isOn)
    private let checkCounter = Atomic<UInt64>(0)
    private let lastBufferFrames = Atomic<Int>(0)
    private let trimCounter = Atomic<UInt64>(0)
    private let trimmedMicroseconds = Atomic<UInt64>(0)
    private let pullCounter = Atomic<UInt64>(0)
    private let shortPullCounter = Atomic<UInt64>(0)
    private let gaveUpCounter = Atomic<UInt64>(0)
    private let cappedCounter = Atomic<UInt64>(0)
    private let rewindCounter = Atomic<UInt64>(0)
    private let driftBits = Atomic<UInt64>(Double(0).bitPattern)

    var voiceBoost: Bool {
        get { voiceBoostFlag.load(ordering: .relaxed) }
        set { voiceBoostFlag.store(newValue, ordering: .relaxed) }
    }

    var smartSpeed: Bool {
        get { smartSpeedFlag.load(ordering: .relaxed) }
        set { smartSpeedFlag.store(newValue, ordering: .relaxed) }
    }

    var baseSpeed: Float {
        get { Float(bitPattern: baseSpeedBits.load(ordering: .relaxed)) }
        set {
            guard newValue.isFinite, newValue > 0 else { return }
            baseSpeedBits.store(newValue.bitPattern, ordering: .relaxed)
        }
    }

    /// Whether `QueuePlayer` has Smart Speed boosting `player.rate` now. Written before the rate changes, as the tap
    /// takes it after a discontinuity, or when it is prepared again. A rate change gave no discontinuity on the
    /// owner's iPhone (`docs/iphone/native-audio.md`).
    var isPlayerBoosted: Bool {
        get { playerBoostedFlag.load(ordering: .relaxed) }
        set { playerBoostedFlag.store(newValue, ordering: .relaxed) }
    }

    /// Seconds on the item's timeline that the tap has analysed for Smart Speed up to: the end of its last buffer.
    /// Not a number when that buffer's time was unusable, or since a reset was requested.
    var analysedThrough: Double {
        get { Double(bitPattern: analysedThroughBits.load(ordering: .relaxed)) }
        set { analysedThroughBits.store(newValue.bitPattern, ordering: .relaxed) }
    }

    /// How many buffers the tap has been given flagged `kMTAudioProcessingTapFlag_StartOfStream` with Smart Speed on.
    var rereads: UInt64 { rereadCounter.load(ordering: .relaxed) }

    /// How many times the tap has been prepared with Smart Speed on.
    var prepares: UInt64 { prepareCounter.load(ordering: .relaxed) }

    /// Whether Smart Speed trims silences in the tap (`SilenceTrimmer`) rather than changing the rate. Set from
    /// `SilenceTrimmer.isOn`; tests of the rate path turn it off.
    var trimsSilence: Bool {
        get { trimsSilenceFlag.load(ordering: .relaxed) }
        set { trimsSilenceFlag.store(newValue, ordering: .relaxed) }
    }

    /// Seconds of media that what is heard runs ahead of the player's clock: what `SilenceTrimmer` dropped since
    /// the player's pipeline last started again.
    var trimDrift: Double {
        get { Double(bitPattern: driftBits.load(ordering: .relaxed)) }
        set { driftBits.store(newValue.bitPattern, ordering: .relaxed) }
    }

    /// The tap's counts, all since the app started but the drift and the last buffer's frames, for the
    /// `smart speed` line (`SmartSpeedStats`).
    var tapCounts: SmartSpeedStats.TapCounts {
        SmartSpeedStats.TapCounts(
            rereads: rereads,
            prepares: prepares,
            checks: checkCounter.load(ordering: .relaxed),
            trims: trimCounter.load(ordering: .relaxed),
            trimmedMicroseconds: trimmedMicroseconds.load(ordering: .relaxed),
            pulls: pullCounter.load(ordering: .relaxed),
            shortPulls: shortPullCounter.load(ordering: .relaxed),
            gaveUp: gaveUpCounter.load(ordering: .relaxed),
            capped: cappedCounter.load(ordering: .relaxed),
            drift: trimDrift,
            bufferFrames: lastBufferFrames.load(ordering: .relaxed),
            rewinds: rewindCounter.load(ordering: .relaxed)
        )
    }

    var hasAnyEffect: Bool { voiceBoost || smartSpeed }

    func countReread() {
        _ = rereadCounter.wrappingAdd(1, ordering: .relaxed)
    }

    func countPrepare() {
        _ = prepareCounter.wrappingAdd(1, ordering: .relaxed)
    }

    /// The tap was given a buffer of `frames` with Smart Speed on.
    func countCheck(frames: Int) {
        _ = checkCounter.wrappingAdd(1, ordering: .relaxed)
        lastBufferFrames.store(frames, ordering: .relaxed)
    }

    /// The tap's buffer began before where an extra pull had ended, with no discontinuity flagged.
    func countRewind() {
        _ = rewindCounter.wrappingAdd(1, ordering: .relaxed)
    }

    /// What `SilenceTrimmer` did to one buffer, and the drift after it.
    func countTrim(_ outcome: SilenceTrimmer.Outcome, sampleRate: Double, drift: Double) {
        if outcome.droppedFrames > 0, sampleRate > 0 {
            _ = trimCounter.wrappingAdd(1, ordering: .relaxed)
            let microseconds = (Double(outcome.droppedFrames) / sampleRate * 1_000_000).rounded()
            _ = trimmedMicroseconds.wrappingAdd(UInt64(microseconds), ordering: .relaxed)
        }
        if outcome.pulls > 0 { _ = pullCounter.wrappingAdd(UInt64(outcome.pulls), ordering: .relaxed) }
        if outcome.shortPulls > 0 { _ = shortPullCounter.wrappingAdd(UInt64(outcome.shortPulls), ordering: .relaxed) }
        if outcome.gaveUp { _ = gaveUpCounter.wrappingAdd(1, ordering: .relaxed) }
        if outcome.capped { _ = cappedCounter.wrappingAdd(1, ordering: .relaxed) }
        trimDrift = drift
    }

    /// Signals the render thread to clear stateful DSP filters on its next buffer without locking.
    func requestReset() {
        analysedThrough = .nan
        _ = resetGenerationCounter.wrappingAdd(1, ordering: .relaxed)
    }

    var resetGeneration: UInt64 {
        resetGenerationCounter.load(ordering: .relaxed)
    }
}

/// Builds an `AVAudioMix` backed by an `MTAudioProcessingTap` for an audio asset or track,
/// with balanced `Unmanaged` context lifetime (`init` retains, `finalize` releases),
/// real-time-safe Smart Speed silence detection, and Voice Boost processing.
///
/// Compiles on both macOS (`AppTests`) and iOS (`App`) with zero UIKit, Capacitor,
/// or `AVAudioSession` dependencies.
enum AudioProcessingTap {
    enum FailureReason: Error, Equatable, Sendable {
        case noAudioTrack
        case tapCreationFailed(OSStatus)
    }

    enum PrepareFailureReason: Equatable, Sendable {
        case unsupportedFormat
        case componentNotFound(OSType)
        case audioUnitFailure(OSStatus)
    }

    struct PrepareFailure: Equatable, Sendable {
        let generation: Int
        let reason: PrepareFailureReason
    }

    /// Loads the asset's audio tracks off the main actor and returns an `AVAudioMix` with a
    /// processing tap on the first audio track. Throws `FailureReason.noAudioTrack` if the
    /// asset exposes no compatible audio track (for example, an HLS stream or non-audio file).
    @concurrent static func makeAudioMix(
        for asset: AVAsset,
        effects: AudioEffectsState,
        generation: Int = 0,
        onSmartSpeedChange: (@Sendable (SmartSpeedTransition) -> Void)? = nil,
        onPrepareFailure: (@Sendable (PrepareFailure) -> Void)? = nil,
        onFinalize: (@Sendable () -> Void)? = nil
    ) async throws -> AVAudioMix {
        let tracks = try await asset.loadTracks(withMediaType: .audio)
        guard let track = tracks.first else {
            throw FailureReason.noAudioTrack
        }
        return try makeAudioMix(
            for: track,
            effects: effects,
            generation: generation,
            onSmartSpeedChange: onSmartSpeedChange,
            onPrepareFailure: onPrepareFailure,
            onFinalize: onFinalize
        )
    }

    /// Synchronously builds an `AVAudioMix` with an `MTAudioProcessingTap` attached to `track`.
    static func makeAudioMix(
        for track: AVAssetTrack,
        effects: AudioEffectsState,
        generation: Int = 0,
        onSmartSpeedChange: (@Sendable (SmartSpeedTransition) -> Void)? = nil,
        onPrepareFailure: (@Sendable (PrepareFailure) -> Void)? = nil,
        onFinalize: (@Sendable () -> Void)? = nil
    ) throws -> AVAudioMix {
        let context = TapContext(
            effects: effects,
            generation: generation,
            onSmartSpeedChange: onSmartSpeedChange,
            onPrepareFailure: onPrepareFailure,
            onFinalize: onFinalize
        )
        var callbacks = MTAudioProcessingTapCallbacks(
            version: kMTAudioProcessingTapCallbacksVersion_0,
            clientInfo: Unmanaged.passUnretained(context).toOpaque(),
            init: tapInitCallback,
            finalize: tapFinalizeCallback,
            prepare: tapPrepareCallback,
            unprepare: tapUnprepareCallback,
            process: tapProcessCallback
        )

        var tap: MTAudioProcessingTap?
        let status = withExtendedLifetime(context) {
            MTAudioProcessingTapCreate(
                kCFAllocatorDefault,
                &callbacks,
                kMTAudioProcessingTapCreationFlag_PreEffects,
                &tap
            )
        }
        guard status == noErr, let tap else {
            throw FailureReason.tapCreationFailed(status)
        }

        let inputParameters = AVMutableAudioMixInputParameters(track: track)
        inputParameters.audioTapProcessor = tap
        let mix = AVMutableAudioMix()
        mix.inputParameters = [inputParameters]
        return mix
    }
}

private final class TapContext {
    let effects: AudioEffectsState
    let generation: Int
    let voiceBoost = VoiceBoostProcessor()
    var smartSpeed = SmartSpeedController()
    let trimmer = SilenceTrimmer()
    /// Two stretches of source are taken to follow one another if they are no further apart than this, in seconds.
    static let sourceTolerance: Double = 0.005
    /// Seconds on the item's timeline where the source last given to the tap ended, extra pulls included. Not a
    /// number if that is not known.
    var sourceEnd = Double.nan
    /// Whether the last buffer took extra source.
    var didPullExtra = false
    var sampleRate: Double = 0
    var isNonInterleavedFloat = false
    var lastResetGeneration: UInt64
    var wasVoiceBoostEnabled = false
    var wasSmartSpeedEnabled = false
    var lastReportedBoosted = false
    private var didReportPrepareFailure = false
    let onSmartSpeedChange: (@Sendable (SmartSpeedTransition) -> Void)?
    let onPrepareFailure: (@Sendable (AudioProcessingTap.PrepareFailure) -> Void)?
    let onFinalize: (@Sendable () -> Void)?

    init(
        effects: AudioEffectsState,
        generation: Int,
        onSmartSpeedChange: (@Sendable (SmartSpeedTransition) -> Void)?,
        onPrepareFailure: (@Sendable (AudioProcessingTap.PrepareFailure) -> Void)?,
        onFinalize: (@Sendable () -> Void)?
    ) {
        self.effects = effects
        self.generation = generation
        self.lastResetGeneration = effects.resetGeneration
        self.onSmartSpeedChange = onSmartSpeedChange
        self.onPrepareFailure = onPrepareFailure
        self.onFinalize = onFinalize
    }

    func tearDownProcessing() {
        isNonInterleavedFloat = false
        sampleRate = 0
        voiceBoost.tearDown()
        smartSpeed.reset()
        lastReportedBoosted = false
        trimmer.tearDown()
        sourceEnd = .nan
        didPullExtra = false
    }

    /// Takes the player's Smart Speed state where the tap reads from now, in place of the state it had read ahead to.
    func adoptPlayerSmartSpeed() {
        let isBoosted = effects.isPlayerBoosted
        smartSpeed.adopt(isBoosted: isBoosted)
        lastReportedBoosted = isBoosted
    }

    func reportPrepareFailureOnce(_ reason: AudioProcessingTap.PrepareFailureReason) {
        guard !didReportPrepareFailure, let handler = onPrepareFailure else { return }
        didReportPrepareFailure = true
        let failure = AudioProcessingTap.PrepareFailure(generation: generation, reason: reason)
        DispatchQueue.main.async {
            handler(failure)
        }
    }

    /// Reports a Smart Speed transition taking effect at `mediaTime` (seconds on the item's timeline,
    /// `nil` if unknown) to the main queue, unless it repeats the last reported state.
    func emitSmartSpeedTransition(isBoosted: Bool, mediaTime: Double?, expectedResetGeneration: UInt64) {
        guard isBoosted != lastReportedBoosted else { return }
        lastReportedBoosted = isBoosted
        guard let handler = onSmartSpeedChange else { return }
        let transition = SmartSpeedTransition(generation: generation, isBoosted: isBoosted, mediaTime: mediaTime)
        let audioEffects = self.effects
        DispatchQueue.main.async {
            guard audioEffects.resetGeneration == expectedResetGeneration else { return }
            handler(transition)
        }
    }

    /// Trims the silence ending the `frames` frames in `bufferList` (`SilenceTrimmer`), which end at `firstEnd` on
    /// the item's timeline, pulling more source from `tap`, and says how far it has analysed: the end of the last
    /// source it was given.
    ///
    /// An extra pull is used only if its time says that it goes on from where the source before it ended. On a Mac,
    /// an `AVAssetReader` gave the frames asked for and no error, but its source did not move on: the next buffer
    /// was the one it would have been anyway (`docs/iphone/native-audio.md`). Such frames would repeat audio.
    func trimSilence(
        tap: MTAudioProcessingTap,
        bufferList: UnsafeMutablePointer<AudioBufferList>,
        frames: Int,
        analysedThrough firstEnd: Double,
        flagsOut: UnsafeMutablePointer<MTAudioProcessingTapFlags>
    ) {
        sourceEnd = firstEnd
        didPullExtra = false
        let sampleRate = self.sampleRate
        let baseSpeed = effects.baseSpeed
        let outcome = trimmer.trim(bufferList: bufferList, frames: frames, baseSpeed: baseSpeed) { list, wanted in
            var pullFlags: MTAudioProcessingTapFlags = 0
            var range = CMTimeRange.invalid
            var got: CMItemCount = 0
            let status = MTAudioProcessingTapGetSourceAudio(tap, wanted, list, &pullFlags, &range, &got)
            guard status == noErr else { return SilenceTrimmer.Pulled(frames: 0, failed: true) }
            let startsStream = (pullFlags & kMTAudioProcessingTapFlag_StartOfStream) != 0
            let endsStream = (pullFlags & kMTAudioProcessingTapFlag_EndOfStream) != 0
            if got > 0 {
                let start = range.isValid && range.start.isNumeric ? range.start.seconds : Double.nan
                // Not a number on either side fails this too. A stream that starts again is taken from wherever.
                guard startsStream || abs(start - self.sourceEnd) <= Self.sourceTolerance else {
                    return SilenceTrimmer.Pulled(frames: 0, isOutOfPlace: true, endsStream: endsStream)
                }
                self.sourceEnd = start + Double(got) / sampleRate
                self.didPullExtra = true
            }
            return SilenceTrimmer.Pulled(frames: got, startsStream: startsStream, endsStream: endsStream)
        }
        if outcome.endedStream { flagsOut.pointee |= kMTAudioProcessingTapFlag_EndOfStream }
        if outcome.startedStream { effects.countReread() }
        effects.analysedThrough = sourceEnd
        effects.countTrim(outcome, sampleRate: sampleRate, drift: trimmer.driftSeconds)
    }

    deinit {
        onFinalize?()
    }
}

private let tapInitCallback: MTAudioProcessingTapInitCallback = { _, clientInfo, tapStorageOut in
    guard let clientInfo else { return }
    let context = Unmanaged<TapContext>.fromOpaque(clientInfo).takeUnretainedValue()
    // Retain once for the tap's lifetime; balanced by `takeRetainedValue()` in `tapFinalizeCallback`.
    tapStorageOut.pointee = Unmanaged.passRetained(context).toOpaque()
}

private let tapFinalizeCallback: MTAudioProcessingTapFinalizeCallback = { tap in
    let storage = MTAudioProcessingTapGetStorage(tap)
    _ = Unmanaged<TapContext>.fromOpaque(storage).takeRetainedValue()
}

private let tapPrepareCallback: MTAudioProcessingTapPrepareCallback = { tap, maxFrames, processingFormat in
    let storage = MTAudioProcessingTapGetStorage(tap)
    let context = Unmanaged<TapContext>.fromOpaque(storage).takeUnretainedValue()
    if context.effects.smartSpeed { context.effects.countPrepare() }
    let format = processingFormat.pointee
    let isNonInterleavedFloat =
        format.mFormatID == kAudioFormatLinearPCM &&
        (format.mFormatFlags & kAudioFormatFlagIsFloat) != 0 &&
        (format.mFormatFlags & kAudioFormatFlagIsNonInterleaved) != 0 &&
        format.mBitsPerChannel == 32
    guard isNonInterleavedFloat, maxFrames > 0, format.mChannelsPerFrame > 0,
          format.mSampleRate.isFinite, format.mSampleRate > 0 else {
        context.tearDownProcessing()
        context.reportPrepareFailureOnce(.unsupportedFormat)
        return
    }
    context.isNonInterleavedFloat = true
    context.sampleRate = format.mSampleRate
    do {
        try context.voiceBoost.prepare(
            sampleRate: format.mSampleRate,
            channelCount: format.mChannelsPerFrame,
            maxFrames: UInt32(maxFrames)
        )
    } catch let error as VoiceBoostProcessor.ProcessorError {
        switch error {
        case .invalidFormat:
            context.tearDownProcessing()
            context.reportPrepareFailureOnce(.unsupportedFormat)
            return
        case .componentNotFound(let subType):
            context.reportPrepareFailureOnce(.componentNotFound(subType))
        case .audioUnitFailure(let status):
            context.reportPrepareFailureOnce(.audioUnitFailure(status))
        }
    } catch {
        context.reportPrepareFailureOnce(.unsupportedFormat)
    }
    // A new pipeline: what is heard starts again level with the player's clock.
    context.trimmer.prepare(
        channelCount: Int(format.mChannelsPerFrame),
        maxFrames: maxFrames,
        sampleRate: format.mSampleRate
    )
    context.effects.trimDrift = 0
    // Prepared again, the tap reads from the playhead, where the player may be boosted.
    context.adoptPlayerSmartSpeed()
    context.lastResetGeneration = context.effects.resetGeneration
    context.wasVoiceBoostEnabled = context.effects.voiceBoost
    context.wasSmartSpeedEnabled = context.effects.smartSpeed
}

private let tapUnprepareCallback: MTAudioProcessingTapUnprepareCallback = { tap in
    let storage = MTAudioProcessingTapGetStorage(tap)
    let context = Unmanaged<TapContext>.fromOpaque(storage).takeUnretainedValue()
    context.tearDownProcessing()
}

private let tapProcessCallback: MTAudioProcessingTapProcessCallback = {
    tap, numberFrames, flags, bufferListInOut, numberFramesOut, flagsOut in
    var timeRange = CMTimeRange.invalid
    let status = MTAudioProcessingTapGetSourceAudio(
        tap,
        numberFrames,
        bufferListInOut,
        flagsOut,
        &timeRange,
        numberFramesOut
    )
    guard status == noErr else { return }

    let frames = numberFramesOut.pointee
    guard frames > 0 else { return }

    // Where this buffer starts on the item's timeline, or `nil` if the tap did not report a usable time.
    // The player renders ahead of the playhead, so transitions carry this time instead of applying at once.
    var bufferStartSeconds: Double?
    if timeRange.isValid, timeRange.start.isNumeric {
        let seconds = timeRange.start.seconds
        if seconds.isFinite { bufferStartSeconds = seconds }
    }

    let storage = MTAudioProcessingTapGetStorage(tap)
    let context = Unmanaged<TapContext>.fromOpaque(storage).takeUnretainedValue()

    let voiceBoostOn = context.effects.voiceBoost
    let smartSpeedOn = context.effects.smartSpeed
    let resetGen = context.effects.resetGeneration
    let isDiscontinuity = ((flags | flagsOut.pointee) & kMTAudioProcessingTapFlag_StartOfStream) != 0
    let resetRequested = resetGen != context.lastResetGeneration
    if resetRequested {
        context.lastResetGeneration = resetGen
    }

    // Not on a discontinuity alone: one, if it comes while playing on, would throw away the EQ, compressor and
    // limiter state mid-speech. Every seek, pause, start, speed or file change requests a reset already.
    if resetRequested || (voiceBoostOn && !context.wasVoiceBoostEnabled) {
        context.voiceBoost.reset()
    }
    context.wasVoiceBoostEnabled = voiceBoostOn

    if isDiscontinuity, smartSpeedOn { context.effects.countReread() }
    if isDiscontinuity {
        // The player's pipeline starts again, and its clock with it: what was trimmed before is behind it.
        context.trimmer.restart()
        context.effects.trimDrift = 0
    }
    if resetRequested || !smartSpeedOn || !context.wasSmartSpeedEnabled {
        // `QueuePlayer` asked for a reset, or Smart Speed is off or was just switched on: start clean.
        context.smartSpeed.reset()
        context.lastReportedBoosted = false
        context.trimmer.reset()
        // A move may take the source back: that is no sign of pulls that don't move it on.
        context.didPullExtra = false
    } else if isDiscontinuity {
        // A discontinuity alone may mean the tap reads again from nearer the playhead, where the state
        // this had read ahead to need not hold. Take the player's: silence there keeps a boost, and
        // speech there ends it through the state machine below. Keeping the look-ahead state could miss
        // the speech that ends a boost. On the owner's iPhone a rate change did not cause one.
        context.adoptPlayerSmartSpeed()
    }
    context.wasSmartSpeedEnabled = smartSpeedOn

    // Measure Smart Speed RMS on raw decoded PCM frames before Voice Boost runs so Voice Boost
    // makeup gain does not shift silence detection thresholds.
    if smartSpeedOn, context.isNonInterleavedFloat, context.sampleRate > 0 {
        // Published before any transition for this buffer, for `QueuePlayer` to tell how far ahead this reads.
        var bufferEndSeconds = Double.nan
        if let bufferStartSeconds {
            bufferEndSeconds = bufferStartSeconds + Double(frames) / context.sampleRate
        }
        context.effects.countCheck(frames: frames)
        if context.effects.trimsSilence {
            // No transitions: the rate is left alone. Not if more could be asked for than the tap was prepared for.
            if numberFrames <= context.trimmer.maxFrames {
                // Not a number on either side is no sign of it.
                if context.didPullExtra, !isDiscontinuity, let bufferStartSeconds,
                   bufferStartSeconds < context.sourceEnd - TapContext.sourceTolerance {
                    // The extra source was not taken from what follows: this buffer holds it again.
                    context.trimmer.sourceWentBack()
                    context.effects.countRewind()
                    context.effects.trimDrift = 0
                }
                context.trimSilence(
                    tap: tap,
                    bufferList: bufferListInOut,
                    frames: frames,
                    analysedThrough: bufferEndSeconds,
                    flagsOut: flagsOut
                )
            } else {
                context.effects.analysedThrough = bufferEndSeconds
            }
        } else {
            context.effects.analysedThrough = bufferEndSeconds
            if let isBoosted = context.smartSpeed.processTransition(
                bufferList: bufferListInOut,
                frameCount: UInt32(frames),
                sampleRate: context.sampleRate,
                baseSpeed: context.effects.baseSpeed
            ) {
                // Entering boost takes effect `silenceDebounceSeconds` into the silence, which the state machine
                // confirmed was long enough, so it may be behind this buffer; leaving it takes effect at the start
                // of the buffer in which speech returned.
                var mediaTime: Double?
                if let bufferStartSeconds {
                    mediaTime = isBoosted
                        ? bufferEndSeconds - context.smartSpeed.boostBackdateSeconds
                        : bufferStartSeconds
                }
                context.emitSmartSpeedTransition(
                    isBoosted: isBoosted,
                    mediaTime: mediaTime,
                    expectedResetGeneration: resetGen
                )
            }
        }
    }

    if voiceBoostOn {
        context.voiceBoost.process(
            bufferList: bufferListInOut,
            frameCount: UInt32(frames),
            enabled: true
        )
    }
}
