import AVFoundation
import Foundation
import MediaToolbox
import Synchronization

/// Lock-free Voice Boost toggle and reset token shared between the main actor
/// (`AVQueuePlaybackEngine`) and Core Audio's real-time `MTAudioProcessingTap` render thread.
final class AudioEffectsState: @unchecked Sendable {
    private let voiceBoostFlag = Atomic<Bool>(false)
    private let resetGenerationCounter = Atomic<UInt64>(0)

    var voiceBoost: Bool {
        get { voiceBoostFlag.load(ordering: .relaxed) }
        set { voiceBoostFlag.store(newValue, ordering: .relaxed) }
    }

    /// Signals the render thread to clear stateful DSP filters on its next buffer without locking.
    func requestReset() {
        _ = resetGenerationCounter.wrappingAdd(1, ordering: .relaxed)
    }

    var resetGeneration: UInt64 {
        resetGenerationCounter.load(ordering: .relaxed)
    }
}

/// Builds an `AVAudioMix` backed by an `MTAudioProcessingTap` for standalone real-time
/// Voice Boost on `AVQueuePlayer`, with balanced `Unmanaged` context lifetime
/// (`init` retains, `finalize` releases) and zero silence-trimming overhead.
///
/// Compiles on both macOS (`AppTests`) and iOS (`App`) with zero `UIKit`, `Capacitor`,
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
    /// Voice Boost processing tap on the first audio track. Throws `FailureReason.noAudioTrack`
    /// if the asset exposes no compatible audio track (for example, an HLS stream or non-audio file).
    @concurrent static func makeAudioMix(
        for asset: AVAsset,
        effects: AudioEffectsState,
        generation: Int = 0,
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
            onPrepareFailure: onPrepareFailure,
            onFinalize: onFinalize
        )
    }

    /// Synchronously builds an `AVAudioMix` with an `MTAudioProcessingTap` attached to `track`.
    static func makeAudioMix(
        for track: AVAssetTrack,
        effects: AudioEffectsState,
        generation: Int = 0,
        onPrepareFailure: (@Sendable (PrepareFailure) -> Void)? = nil,
        onFinalize: (@Sendable () -> Void)? = nil
    ) throws -> AVAudioMix {
        let context = TapContext(
            effects: effects,
            generation: generation,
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
    var lastResetGeneration: UInt64
    var wasVoiceBoostEnabled = false
    private var didReportPrepareFailure = false
    let onPrepareFailure: (@Sendable (AudioProcessingTap.PrepareFailure) -> Void)?
    let onFinalize: (@Sendable () -> Void)?

    init(
        effects: AudioEffectsState,
        generation: Int,
        onPrepareFailure: (@Sendable (AudioProcessingTap.PrepareFailure) -> Void)?,
        onFinalize: (@Sendable () -> Void)?
    ) {
        self.effects = effects
        self.generation = generation
        self.lastResetGeneration = effects.resetGeneration
        self.onPrepareFailure = onPrepareFailure
        self.onFinalize = onFinalize
    }

    func tearDownProcessing() {
        voiceBoost.tearDown()
    }

    func reportPrepareFailureOnce(_ reason: AudioProcessingTap.PrepareFailureReason) {
        guard !didReportPrepareFailure, let handler = onPrepareFailure else { return }
        didReportPrepareFailure = true
        let failure = AudioProcessingTap.PrepareFailure(generation: generation, reason: reason)
        DispatchQueue.main.async {
            handler(failure)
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
    context.lastResetGeneration = context.effects.resetGeneration
    context.wasVoiceBoostEnabled = context.effects.voiceBoost
}

private let tapUnprepareCallback: MTAudioProcessingTapUnprepareCallback = { tap in
    let storage = MTAudioProcessingTapGetStorage(tap)
    let context = Unmanaged<TapContext>.fromOpaque(storage).takeUnretainedValue()
    context.tearDownProcessing()
}

private let tapProcessCallback: MTAudioProcessingTapProcessCallback = {
    tap, numberFrames, _, bufferListInOut, numberFramesOut, flagsOut in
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
    let resetGen = context.effects.resetGeneration
    let resetRequested = resetGen != context.lastResetGeneration
    if resetRequested {
        context.lastResetGeneration = resetGen
    }

    if resetRequested || (voiceBoostOn && !context.wasVoiceBoostEnabled) {
        context.voiceBoost.reset()
    }
    context.wasVoiceBoostEnabled = voiceBoostOn

    if voiceBoostOn {
        context.voiceBoost.process(
            bufferList: bufferListInOut,
            frameCount: UInt32(frames),
            enabled: true
        )
    }
}
