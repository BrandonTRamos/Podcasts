import AVFoundation
import Foundation
import MediaToolbox
import Synchronization

/// Lock-free effect toggles, playback speed bounds, and reset token shared between the main actor
/// (`QueuePlayer`) and Core Audio's real-time `MTAudioProcessingTap` render thread.
final class AudioEffectsState: @unchecked Sendable {
    private let voiceBoostFlag = Atomic<Bool>(false)
    private let smartSpeedFlag = Atomic<Bool>(false)
    private let baseSpeedBits = Atomic<UInt32>(Float(1.0).bitPattern)
    private let maxAllowedSpeedBits = Atomic<UInt32>(SmartSpeedController.standardMaxSpeed.bitPattern)
    private let resetGenerationCounter = Atomic<UInt64>(0)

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

    var maxAllowedSpeed: Float {
        get { Float(bitPattern: maxAllowedSpeedBits.load(ordering: .relaxed)) }
        set {
            guard newValue.isFinite, newValue > 0 else { return }
            maxAllowedSpeedBits.store(newValue.bitPattern, ordering: .relaxed)
        }
    }

    var hasAnyEffect: Bool { voiceBoost || smartSpeed }

    /// Signals the render thread to clear stateful DSP filters on its next buffer without locking.
    func requestReset() {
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
    context.smartSpeed.reset()
    context.lastReportedBoosted = false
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

    if isDiscontinuity || resetRequested || (voiceBoostOn && !context.wasVoiceBoostEnabled) {
        context.voiceBoost.reset()
    }
    context.wasVoiceBoostEnabled = voiceBoostOn

    if resetRequested || !smartSpeedOn || !context.wasSmartSpeedEnabled {
        // `QueuePlayer` asked for a reset, or Smart Speed is off or was just switched on: start clean.
        context.smartSpeed.reset()
        context.lastReportedBoosted = false
    } else if isDiscontinuity {
        // A discontinuity alone (for example after our own `player.rate` change) re-reads from the
        // playhead. Keep the boost: silence there changes nothing, and speech there ends the boost
        // through the state machine below. Resetting here would cascade into repeated rate changes.
        context.smartSpeed.resetDebounce()
    }
    context.wasSmartSpeedEnabled = smartSpeedOn

    // Measure Smart Speed RMS on raw decoded PCM frames before Voice Boost runs so Voice Boost
    // makeup gain does not shift silence detection thresholds.
    if smartSpeedOn, context.isNonInterleavedFloat, context.sampleRate > 0 {
        if let isBoosted = context.smartSpeed.processTransition(
            bufferList: bufferListInOut,
            frameCount: UInt32(frames),
            sampleRate: context.sampleRate,
            baseSpeed: context.effects.baseSpeed,
            maxAllowedSpeed: context.effects.maxAllowedSpeed
        ) {
            // Entering boost takes effect at the end of the buffer that completed the silence debounce;
            // leaving it takes effect at the start of the buffer in which speech returned.
            var mediaTime: Double?
            if let bufferStartSeconds {
                mediaTime = isBoosted
                    ? bufferStartSeconds + Double(frames) / context.sampleRate
                    : bufferStartSeconds
            }
            context.emitSmartSpeedTransition(
                isBoosted: isBoosted,
                mediaTime: mediaTime,
                expectedResetGeneration: resetGen
            )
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
