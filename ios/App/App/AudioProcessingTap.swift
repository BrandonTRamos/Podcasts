import AVFoundation
import Foundation
import MediaToolbox
import Synchronization

/// Lock-free effect toggles and reset token shared between the main actor (`QueuePlayer`)
/// and Core Audio's real-time `MTAudioProcessingTap` render thread.
final class AudioEffectsState: @unchecked Sendable {
    private let voiceBoostFlag = Atomic<Bool>(false)
    private let smartSpeedFlag = Atomic<Bool>(false)
    private let resetGenerationCounter = Atomic<UInt64>(0)

    var voiceBoost: Bool {
        get { voiceBoostFlag.load(ordering: .relaxed) }
        set { voiceBoostFlag.store(newValue, ordering: .relaxed) }
    }

    var smartSpeed: Bool {
        get { smartSpeedFlag.load(ordering: .relaxed) }
        set { smartSpeedFlag.store(newValue, ordering: .relaxed) }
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
    enum FailureReason: Error {
        case noAudioTrack
        case tapCreationFailed(OSStatus)

        /// Safe error with Apple domain and code only (no raw strings or URLs) for `Failure` / `PlaybackLog`.
        var logError: NSError {
            switch self {
            case .noAudioTrack:
                return NSError(domain: "AVFoundationErrorDomain", code: -11800)
            case .tapCreationFailed(let status):
                return NSError(domain: NSOSStatusErrorDomain, code: Int(status))
            }
        }
    }

    /// Loads the asset's audio tracks off the main actor and returns an `AVAudioMix` with a
    /// processing tap on the first audio track. Throws `FailureReason.noAudioTrack` if the
    /// asset exposes no compatible audio track (for example, an HLS stream or non-audio file).
    @concurrent static func makeAudioMix(
        for asset: AVAsset,
        effects: AudioEffectsState,
        generation: Int = 0,
        onSmartSpeedChange: (@Sendable (Int, Bool) -> Void)? = nil,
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
            onFinalize: onFinalize
        )
    }

    /// Synchronously builds an `AVAudioMix` with an `MTAudioProcessingTap` attached to `track`.
    static func makeAudioMix(
        for track: AVAssetTrack,
        effects: AudioEffectsState,
        generation: Int = 0,
        onSmartSpeedChange: (@Sendable (Int, Bool) -> Void)? = nil,
        onFinalize: (@Sendable () -> Void)? = nil
    ) throws -> AVAudioMix {
        let context = TapContext(
            effects: effects,
            generation: generation,
            onSmartSpeedChange: onSmartSpeedChange,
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
    let onSmartSpeedChange: (@Sendable (Int, Bool) -> Void)?
    let onFinalize: (@Sendable () -> Void)?

    init(
        effects: AudioEffectsState,
        generation: Int,
        onSmartSpeedChange: (@Sendable (Int, Bool) -> Void)?,
        onFinalize: (@Sendable () -> Void)?
    ) {
        self.effects = effects
        self.generation = generation
        self.lastResetGeneration = effects.resetGeneration
        self.onSmartSpeedChange = onSmartSpeedChange
        self.onFinalize = onFinalize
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
        context.isNonInterleavedFloat = false
        context.sampleRate = 0
        context.voiceBoost.tearDown()
        context.smartSpeed.reset()
        return
    }
    context.isNonInterleavedFloat = true
    context.sampleRate = format.mSampleRate
    try? context.voiceBoost.prepare(
        sampleRate: format.mSampleRate,
        channelCount: format.mChannelsPerFrame,
        maxFrames: UInt32(maxFrames)
    )
    context.smartSpeed.reset()
    context.lastResetGeneration = context.effects.resetGeneration
    context.wasVoiceBoostEnabled = context.effects.voiceBoost
    context.wasSmartSpeedEnabled = context.effects.smartSpeed
}

private let tapUnprepareCallback: MTAudioProcessingTapUnprepareCallback = { tap in
    let storage = MTAudioProcessingTapGetStorage(tap)
    let context = Unmanaged<TapContext>.fromOpaque(storage).takeUnretainedValue()
    context.isNonInterleavedFloat = false
    context.sampleRate = 0
    context.voiceBoost.tearDown()
    context.smartSpeed.reset()
}

private let tapProcessCallback: MTAudioProcessingTapProcessCallback = {
    tap, numberFrames, flags, bufferListInOut, numberFramesOut, flagsOut in
    let status = MTAudioProcessingTapGetSourceAudio(
        tap,
        numberFrames,
        bufferListInOut,
        flagsOut,
        nil,
        numberFramesOut
    )
    guard status == noErr else { return }

    let frames = numberFramesOut.pointee
    guard frames > 0 else { return }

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

    let wasSmartSpeedBoosted = context.smartSpeed.isBoosted
    if isDiscontinuity || resetRequested || !smartSpeedOn || (smartSpeedOn && !context.wasSmartSpeedEnabled) {
        context.smartSpeed.reset()
        if isDiscontinuity, !resetRequested, smartSpeedOn, wasSmartSpeedBoosted,
           let handler = context.onSmartSpeedChange {
            let generation = context.generation
            let effects = context.effects
            DispatchQueue.main.async {
                guard effects.resetGeneration == resetGen else { return }
                handler(generation, false)
            }
        }
    }
    context.wasSmartSpeedEnabled = smartSpeedOn

    // Measure Smart Speed RMS on raw decoded PCM frames before Voice Boost runs so Voice Boost
    // makeup gain does not shift silence detection thresholds.
    if smartSpeedOn, context.isNonInterleavedFloat, context.sampleRate > 0 {
        if let isBoosted = context.smartSpeed.process(
            bufferList: bufferListInOut,
            frameCount: UInt32(frames),
            sampleRate: context.sampleRate
        ), let handler = context.onSmartSpeedChange {
            let generation = context.generation
            let effects = context.effects
            DispatchQueue.main.async {
                guard effects.resetGeneration == resetGen else { return }
                handler(generation, isBoosted)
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
