import AudioToolbox
import AVFoundation
import CoreAudioTypes
import Foundation

/// Real-time Voice Boost DSP processor built on Apple's built-in Audio Units:
/// `NBandEQ` (85 Hz high-pass rumble cut + 2.8 kHz speech-presence lift) ->
/// `DynamicsProcessor` (spoken-audio leveling) -> `PeakLimiter` (-1.0 dBFS ceiling).
///
/// Compiles on both macOS (`AppTests`) and iOS (`App`) with zero UIKit, Capacitor,
/// or `AVAudioSession` imports. After `prepare(sampleRate:channelCount:maxFrames:)`,
/// `process(bufferList:frameCount:enabled:)` runs in place on non-interleaved 32-bit
/// float PCM with zero heap allocations, locks, or main-actor calls.
final class VoiceBoostProcessor {
    enum ProcessorError: Error, Equatable, Sendable {
        case invalidFormat
        case componentNotFound(OSType)
        case audioUnitFailure(OSStatus)
    }

    // Tuned spoken-audio defaults (spec: Voice Boost DSP defaults).
    private static let highPassHz: AudioUnitParameterValue = 85.0
    private static let presenceHz: AudioUnitParameterValue = 2800.0
    private static let presenceGainDb: AudioUnitParameterValue = 2.5
    /// ~1.2 octaves corresponds to a moderate Q (~1.15) around 2.8 kHz.
    private static let presenceBandwidthOctaves: AudioUnitParameterValue = 1.2

    private static let compressorThresholdDb: AudioUnitParameterValue = -24.0
    private static let compressorHeadRoomDb: AudioUnitParameterValue = 10.0
    /// 1:1 expansion keeps quiet speakers from being gated down.
    private static let compressorExpansionRatio: AudioUnitParameterValue = 1.0
    private static let compressorAttackSeconds: AudioUnitParameterValue = 0.010
    private static let compressorReleaseSeconds: AudioUnitParameterValue = 0.150
    /// +6.0 dB compressor makeup compensates for the -1.0 dB post-limiter ceiling trim (`outputTrimLinear`)
    /// so quiet speech receives the spec's +5.0 dB net makeup gain while peaks stay capped at -1.0 dBFS.
    private static let compressorMakeupGainDb: AudioUnitParameterValue = 6.0

    private static let limiterAttackSeconds: AudioUnitParameterValue = 0.007
    private static let limiterDecaySeconds: AudioUnitParameterValue = 0.050
    private static let limiterPreGainDb: AudioUnitParameterValue = 0.0
    /// -1.0 dBFS linear ceiling trim applied after the 0 dBFS peak limiter.
    private static let outputTrimLinear: Float = 0.89125094

    private var eqUnit: AudioUnit?
    private var dynamicsUnit: AudioUnit?
    private var limiterUnit: AudioUnit?

    private var channelCount: UInt32 = 0
    private var maxFrames: UInt32 = 0
    private var sampleTime: Double = 0
    private var isPrepared = false

    /// Pre-allocated non-interleaved scratch buffer (`channelCount * maxFrames` floats).
    private var inputScratch: UnsafeMutablePointer<Float>?
    private var inputScratchCapacity = 0
    /// Pre-allocated `AudioBufferList` view used to slice frames into `<= maxFrames` chunks without allocating.
    private var chunkBufferList: UnsafeMutableAudioBufferListPointer?

    init() {}

    deinit {
        tearDown()
    }

    /// Configures and initializes the Audio Unit chain and pre-allocates scratch buffers.
    /// Call before audio renders (never on the real-time render thread).
    func prepare(sampleRate: Double, channelCount: UInt32, maxFrames: UInt32) throws {
        tearDown()
        guard sampleRate.isFinite, sampleRate > 0, channelCount > 0, maxFrames > 0 else {
            throw ProcessorError.invalidFormat
        }

        let eq = try makeUnit(subType: kAudioUnitSubType_NBandEQ)
        let dynamics = try makeUnit(subType: kAudioUnitSubType_DynamicsProcessor)
        let limiter = try makeUnit(subType: kAudioUnitSubType_PeakLimiter)
        eqUnit = eq
        dynamicsUnit = dynamics
        limiterUnit = limiter

        do {
            var format = AudioStreamBasicDescription(
                mSampleRate: sampleRate,
                mFormatID: kAudioFormatLinearPCM,
                mFormatFlags: kAudioFormatFlagsNativeFloatPacked | kAudioFormatFlagIsNonInterleaved,
                mBytesPerPacket: UInt32(MemoryLayout<Float>.size),
                mFramesPerPacket: 1,
                mBytesPerFrame: UInt32(MemoryLayout<Float>.size),
                mChannelsPerFrame: channelCount,
                mBitsPerChannel: UInt32(MemoryLayout<Float>.size * 8),
                mReserved: 0
            )
            var maxFramesValue = maxFrames

            for unit in [eq, dynamics, limiter] {
                try setProperty(unit, kAudioUnitProperty_StreamFormat, kAudioUnitScope_Input, 0, &format)
                try setProperty(unit, kAudioUnitProperty_StreamFormat, kAudioUnitScope_Output, 0, &format)
                try setProperty(unit, kAudioUnitProperty_MaximumFramesPerSlice, kAudioUnitScope_Global, 0, &maxFramesValue)
            }

            try configureEQ(eq)
            try configureDynamics(dynamics)
            try configureLimiter(limiter)

            var inputCallback = AURenderCallbackStruct(
                inputProc: voiceBoostEQInputCallback,
                inputProcRefCon: Unmanaged.passUnretained(self).toOpaque()
            )
            try setProperty(eq, kAudioUnitProperty_SetRenderCallback, kAudioUnitScope_Input, 0, &inputCallback)

            var eqToDynamics = AudioUnitConnection(sourceAudioUnit: eq, sourceOutputNumber: 0, destInputNumber: 0)
            try setProperty(dynamics, kAudioUnitProperty_MakeConnection, kAudioUnitScope_Input, 0, &eqToDynamics)

            var dynamicsToLimiter = AudioUnitConnection(sourceAudioUnit: dynamics, sourceOutputNumber: 0, destInputNumber: 0)
            try setProperty(limiter, kAudioUnitProperty_MakeConnection, kAudioUnitScope_Input, 0, &dynamicsToLimiter)

            for unit in [eq, dynamics, limiter] {
                let status = AudioUnitInitialize(unit)
                guard status == noErr else { throw ProcessorError.audioUnitFailure(status) }
            }

            let scratchCount = Int(channelCount) * Int(maxFrames)
            let scratch = UnsafeMutablePointer<Float>.allocate(capacity: scratchCount)
            scratch.initialize(repeating: 0, count: scratchCount)
            inputScratch = scratch
            inputScratchCapacity = scratchCount
            chunkBufferList = AudioBufferList.allocate(maximumBuffers: Int(channelCount))

            self.channelCount = channelCount
            self.maxFrames = maxFrames
            self.sampleTime = 0
            self.isPrepared = true
        } catch {
            tearDown()
            throw error
        }
    }

    /// Clears internal EQ, compressor, and limiter filter/envelope state (e.g. on seeks or episode switches).
    /// Safe to call from the render thread or when stopped; performs no heap allocations.
    func reset() {
        if let eqUnit { _ = AudioUnitReset(eqUnit, kAudioUnitScope_Global, 0) }
        if let dynamicsUnit { _ = AudioUnitReset(dynamicsUnit, kAudioUnitScope_Global, 0) }
        if let limiterUnit { _ = AudioUnitReset(limiterUnit, kAudioUnitScope_Global, 0) }
    }

    /// Processes non-interleaved 32-bit float PCM buffers in place.
    /// When `enabled` is `false`, returns immediately leaving `bufferList` bit-identical.
    /// Real-time safe: zero heap allocations, locks, or main-actor calls.
    func process(bufferList: UnsafeMutablePointer<AudioBufferList>, frameCount: UInt32, enabled: Bool) {
        guard enabled, frameCount > 0, isPrepared,
              let limiterUnit, let inputScratch, let chunkBufferList else { return }

        let buffers = UnsafeMutableAudioBufferListPointer(bufferList)
        let channels = Int(channelCount)
        guard buffers.count == channels else { return }

        let maxChunk = Int(maxFrames)
        let floatSize = MemoryLayout<Float>.size
        let totalFrames = Int(frameCount)
        let requiredBytes = totalFrames * floatSize
        for ch in 0..<channels {
            guard buffers[ch].mData != nil, Int(buffers[ch].mDataByteSize) >= requiredBytes else { return }
        }

        var offset = 0

        while offset < totalFrames {
            let chunk = min(maxChunk, totalFrames - offset)
            let chunkBytes = UInt32(chunk * floatSize)

            // Copy and sanitize incoming samples into the pre-allocated scratch buffer
            // so non-finite input samples can never poison IIR filter state.
            for ch in 0..<channels {
                guard let raw = buffers[ch].mData else { return }
                let src = raw.assumingMemoryBound(to: Float.self).advanced(by: offset)
                let dst = inputScratch.advanced(by: ch * maxChunk)
                for i in 0..<chunk {
                    let s = src[i]
                    dst[i] = s.isFinite ? s : 0.0
                }
                chunkBufferList[ch] = AudioBuffer(
                    mNumberChannels: 1,
                    mDataByteSize: chunkBytes,
                    mData: UnsafeMutableRawPointer(src)
                )
            }

            var actionFlags = AudioUnitRenderActionFlags()
            var timeStamp = AudioTimeStamp()
            timeStamp.mFlags = .sampleTimeValid
            timeStamp.mSampleTime = sampleTime
            let status = AudioUnitRender(
                limiterUnit,
                &actionFlags,
                &timeStamp,
                0,
                UInt32(chunk),
                chunkBufferList.unsafeMutablePointer
            )
            sampleTime += Double(chunk)

            if status == noErr {
                let trim = Self.outputTrimLinear
                for ch in 0..<channels {
                    guard let outRaw = chunkBufferList[ch].mData, let destRaw = buffers[ch].mData else { continue }
                    let out = outRaw.assumingMemoryBound(to: Float.self)
                    let dest = destRaw.assumingMemoryBound(to: Float.self).advanced(by: offset)
                    for i in 0..<chunk {
                        let s = out[i] * trim
                        if s.isFinite {
                            dest[i] = min(max(s, -1.0), 1.0)
                        } else {
                            dest[i] = 0.0
                        }
                    }
                }
            } else {
                // Fall back to sanitized input samples on an unexpected AU render error.
                for ch in 0..<channels {
                    guard let destRaw = buffers[ch].mData else { continue }
                    let dest = destRaw.assumingMemoryBound(to: Float.self).advanced(by: offset)
                    let src = inputScratch.advanced(by: ch * maxChunk)
                    memcpy(dest, src, chunk * floatSize)
                }
            }

            offset += chunk
        }
    }

    /// Feeds the current chunk's sanitized input samples to `eqUnit` when pulled by `AudioUnitRender`.
    fileprivate func provideInput(frameCount: UInt32, to ioData: UnsafeMutablePointer<AudioBufferList>) {
        guard let inputScratch else { return }
        let buffers = UnsafeMutableAudioBufferListPointer(ioData)
        let channels = min(buffers.count, Int(channelCount))
        let maxChunk = Int(maxFrames)
        let frames = min(Int(frameCount), maxChunk)
        let copyBytes = frames * MemoryLayout<Float>.size
        let totalBytes = Int(frameCount) * MemoryLayout<Float>.size

        for ch in 0..<channels {
            let src = inputScratch.advanced(by: ch * maxChunk)
            if let dst = buffers[ch].mData {
                memcpy(dst, src, copyBytes)
                if totalBytes > copyBytes {
                    memset(dst.advanced(by: copyBytes), 0, totalBytes - copyBytes)
                }
            } else {
                buffers[ch].mData = UnsafeMutableRawPointer(src)
            }
            buffers[ch].mNumberChannels = 1
            buffers[ch].mDataByteSize = UInt32(totalBytes)
        }
    }

    /// Releases Audio Units and scratch memory. Safe to call repeatedly.
    func tearDown() {
        isPrepared = false
        for unit in [limiterUnit, dynamicsUnit, eqUnit].compactMap({ $0 }) {
            _ = AudioUnitUninitialize(unit)
            _ = AudioComponentInstanceDispose(unit)
        }
        limiterUnit = nil
        dynamicsUnit = nil
        eqUnit = nil

        if let inputScratch {
            inputScratch.deinitialize(count: inputScratchCapacity)
            inputScratch.deallocate()
            self.inputScratch = nil
            self.inputScratchCapacity = 0
        }
        if let chunkBufferList {
            free(chunkBufferList.unsafeMutablePointer)
            self.chunkBufferList = nil
        }
        channelCount = 0
        maxFrames = 0
    }

    private func makeUnit(subType: OSType) throws -> AudioUnit {
        var description = AudioComponentDescription(
            componentType: kAudioUnitType_Effect,
            componentSubType: subType,
            componentManufacturer: kAudioUnitManufacturer_Apple,
            componentFlags: 0,
            componentFlagsMask: 0
        )
        guard let component = AudioComponentFindNext(nil, &description) else {
            throw ProcessorError.componentNotFound(subType)
        }
        var instance: AudioUnit?
        let status = AudioComponentInstanceNew(component, &instance)
        guard status == noErr, let unit = instance else {
            throw ProcessorError.audioUnitFailure(status)
        }
        return unit
    }

    private func configureEQ(_ unit: AudioUnit) throws {
        var bands: UInt32 = 2
        try setProperty(unit, AudioUnitPropertyID(kAUNBandEQProperty_NumberOfBands), kAudioUnitScope_Global, 0, &bands)

        // Band 0: 85 Hz 2nd-order Butterworth high-pass filter to remove rumble and handling noise.
        try setParameter(unit, AudioUnitParameterID(kAUNBandEQParam_FilterType + 0), AudioUnitParameterValue(kAUNBandEQFilterType_2ndOrderButterworthHighPass))
        try setParameter(unit, AudioUnitParameterID(kAUNBandEQParam_Frequency + 0), Self.highPassHz)
        try setParameter(unit, AudioUnitParameterID(kAUNBandEQParam_BypassBand + 0), 0.0)

        // Band 1: gentle speech-presence peaking boost at 2.8 kHz (+2.5 dB, moderate Q).
        try setParameter(unit, AudioUnitParameterID(kAUNBandEQParam_FilterType + 1), AudioUnitParameterValue(kAUNBandEQFilterType_Parametric))
        try setParameter(unit, AudioUnitParameterID(kAUNBandEQParam_Frequency + 1), Self.presenceHz)
        try setParameter(unit, AudioUnitParameterID(kAUNBandEQParam_Gain + 1), Self.presenceGainDb)
        try setParameter(unit, AudioUnitParameterID(kAUNBandEQParam_Bandwidth + 1), Self.presenceBandwidthOctaves)
        try setParameter(unit, AudioUnitParameterID(kAUNBandEQParam_BypassBand + 1), 0.0)
    }

    private func configureDynamics(_ unit: AudioUnit) throws {
        try setParameter(unit, AudioUnitParameterID(kDynamicsProcessorParam_Threshold), Self.compressorThresholdDb)
        try setParameter(unit, AudioUnitParameterID(kDynamicsProcessorParam_HeadRoom), Self.compressorHeadRoomDb)
        try setParameter(unit, AudioUnitParameterID(kDynamicsProcessorParam_ExpansionRatio), Self.compressorExpansionRatio)
        try setParameter(unit, AudioUnitParameterID(kDynamicsProcessorParam_AttackTime), Self.compressorAttackSeconds)
        try setParameter(unit, AudioUnitParameterID(kDynamicsProcessorParam_ReleaseTime), Self.compressorReleaseSeconds)
        try setParameter(unit, AudioUnitParameterID(kDynamicsProcessorParam_OverallGain), Self.compressorMakeupGainDb)
    }

    private func configureLimiter(_ unit: AudioUnit) throws {
        try setParameter(unit, AudioUnitParameterID(kLimiterParam_AttackTime), Self.limiterAttackSeconds)
        try setParameter(unit, AudioUnitParameterID(kLimiterParam_DecayTime), Self.limiterDecaySeconds)
        try setParameter(unit, AudioUnitParameterID(kLimiterParam_PreGain), Self.limiterPreGainDb)
    }

    private func setProperty<T>(
        _ unit: AudioUnit, _ property: AudioUnitPropertyID, _ scope: AudioUnitScope, _ element: AudioUnitElement,
        _ value: inout T
    ) throws {
        let status = withUnsafeBytes(of: &value) { bytes in
            AudioUnitSetProperty(unit, property, scope, element, bytes.baseAddress, UInt32(bytes.count))
        }
        guard status == noErr else { throw ProcessorError.audioUnitFailure(status) }
    }

    private func setParameter(_ unit: AudioUnit, _ parameter: AudioUnitParameterID, _ value: AudioUnitParameterValue) throws {
        let status = AudioUnitSetParameter(unit, parameter, kAudioUnitScope_Global, 0, value, 0)
        guard status == noErr else { throw ProcessorError.audioUnitFailure(status) }
    }
}

private let voiceBoostEQInputCallback: AURenderCallback = {
    inRefCon, _, _, _, inNumberFrames, ioData in
    guard let ioData else { return noErr }
    let processor = Unmanaged<VoiceBoostProcessor>.fromOpaque(inRefCon).takeUnretainedValue()
    processor.provideInput(frameCount: inNumberFrames, to: ioData)
    return noErr
}
