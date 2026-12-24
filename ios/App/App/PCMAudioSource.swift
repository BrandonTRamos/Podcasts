import AudioToolbox
import AVFoundation
import CoreAudioTypes
import Foundation

/// Canonical linear PCM audio format used throughout the sample-buffer playback pipeline
/// (non-interleaved 32-bit native float PCM at the stream's native sample rate and channel count).
struct PCMFormat: Equatable, Sendable {
    let sampleRate: Double
    let channelCount: UInt32

    var isValid: Bool {
        sampleRate.isFinite && sampleRate > 0 && channelCount > 0
    }

    /// Canonical non-interleaved 32-bit float `AudioStreamBasicDescription` for Core Audio DSP & decoding.
    var float32NonInterleavedASBD: AudioStreamBasicDescription {
        AudioStreamBasicDescription(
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
    }

    /// Packed interleaved 32-bit float `AudioStreamBasicDescription` for `AVSampleBufferAudioRenderer`.
    /// `AVSampleBufferAudioRenderer` requires interleaved LPCM with valid per-sample sizes; non-interleaved
    /// `CMSampleBuffer`s built without sample sizes report `totalSampleSize == 0` (`-12735`) and render silence.
    var float32InterleavedASBD: AudioStreamBasicDescription {
        let bytesPerFrame = UInt32(MemoryLayout<Float>.size) * channelCount
        return AudioStreamBasicDescription(
            mSampleRate: sampleRate,
            mFormatID: kAudioFormatLinearPCM,
            mFormatFlags: kAudioFormatFlagsNativeFloatPacked,
            mBytesPerPacket: bytesPerFrame,
            mFramesPerPacket: 1,
            mBytesPerFrame: bytesPerFrame,
            mChannelsPerFrame: channelCount,
            mBitsPerChannel: UInt32(MemoryLayout<Float>.size * 8),
            mReserved: 0
        )
    }
}

/// A chunk of decoded non-interleaved 32-bit float PCM frames carrying its exact source media start frame.
struct PCMChunk: Equatable, Sendable {
    /// Non-interleaved samples (`channels.count == Int(format.channelCount)`, each channel has `frameCount` floats).
    var channels: [[Float]]
    /// Exact source media frame index of sample `0` in this chunk (in `format.sampleRate` samples).
    let mediaStartFrame: Int64
    let format: PCMFormat

    var frameCount: Int { channels.first?.count ?? 0 }
    var mediaEndFrame: Int64 { mediaStartFrame + Int64(frameCount) }
}

/// Outcome of opening a `PCMAudioSource` on the background decode queue.
enum PCMSourceOpenResult {
    /// Source is immediately open and ready to read decoded PCM frames.
    case ready(format: PCMFormat, duration: Double?, actualStartSeconds: Double)
    /// Source is opening asynchronously (e.g. progressive HTTP stream); engine should wait for `onDataAvailable`.
    case pending
    /// Source cannot be decoded by the custom engine; fall back silently to the standard engine.
    case fallback(PlaybackEngineFallbackReason)
    /// Source failed to open.
    case failure(Error)
}

/// Outcome of seeking a `PCMAudioSource` on the background decode queue.
enum PCMSourceSeekResult {
    /// Seek completed immediately; the next `read` starts at `actualSeconds`.
    case ready(actualSeconds: Double)
    /// Seek is awaiting asynchronous data (e.g. HTTP byte-range fetch); engine should wait for `onDataAvailable`.
    case pending(targetSeconds: Double)
    /// Source cannot perform this seek (e.g. non-Range stream requiring standard fallback).
    case fallback(PlaybackEngineFallbackReason)
    /// Seek failed.
    case failure(Error)
}

/// Outcome of pulling decoded PCM frames from a `PCMAudioSource` on the background decode queue.
enum PCMSourceReadResult {
    /// Decoded PCM frames ready for silence trimming and Voice Boost processing.
    case frames(PCMChunk)
    /// Temporarily waiting for more compressed bytes (progressive streaming); resume when `onDataAvailable` fires.
    case waiting
    /// True end of the audio source.
    case eof
    /// Source container or codec cannot be decoded by the custom engine; fall back to the standard engine.
    case fallback(PlaybackEngineFallbackReason)
    /// Unrecoverable read or decode error.
    case failure(Error)
}

/// Pluggable decoded PCM audio source consumed by `SampleBufferPlaybackEngine` strictly on its background
/// serial decode queue.
///
/// Implemented by `LocalFilePCMSource` (`ExtAudioFile` offline decoder) and designed so progressive HTTP
/// streaming (`AudioFileStream` + `AudioConverter` + byte cache) plugs in behind the exact same seam.
protocol PCMAudioSource: AnyObject {
    var format: PCMFormat? { get }
    var duration: Double? { get }
    var isReady: Bool { get }
    /// False if reading past the ordinary render buffer could block on the network.
    var canPrepareAdBreak: Bool { get }

    /// Invoked on the decode queue when asynchronous data arrives (e.g. stream startup or refill after `.waiting`).
    var onDataAvailable: (() -> Void)? { get set }
    /// Invoked on the decode queue when duration becomes known or refined during streaming.
    var onDurationUpdated: ((Double) -> Void)? { get set }
    /// Invoked on the decode queue on sanitized network errors for the playback log.
    var onNetworkError: ((Failure) -> Void)? { get set }

    /// Opens the source positioned at `seconds`. Must be called on the decode queue.
    func open(at seconds: Double) -> PCMSourceOpenResult
    /// Advances an asynchronous `.pending` open when new data arrives. Must be called on the decode queue.
    func pollOpen(requestedStartSeconds: Double) -> PCMSourceOpenResult
    /// Seeks the source to `seconds`. Must be called on the decode queue.
    func seek(to seconds: Double) -> PCMSourceSeekResult
    /// Pulls up to `maxFrames` decoded PCM frames. Must be called on the decode queue.
    func read(maxFrames: Int) -> PCMSourceReadResult
    /// Seconds of source audio currently available past `mediaSeconds`, or `nil` if unknown.
    func bufferedSeconds(from mediaSeconds: Double) -> Double?
    /// Thread-safely aborts any in-flight asynchronous network/blocking I/O immediately (called before
    /// episode switch, unload, or teardown so decode-queue waits unblock without delay).
    func cancelPendingIO()
    /// Thread-safely aborts any in-flight range/seek I/O before a newer seek runs.
    func cancelPendingSeekIO()
    /// Cancels in-flight work and releases underlying decoder/network resources. Safe to call repeatedly.
    func close()
}

extension PCMAudioSource {
    var canPrepareAdBreak: Bool { true }

    func pollOpen(requestedStartSeconds: Double) -> PCMSourceOpenResult {
        if isReady, let format {
            return .ready(format: format, duration: duration, actualStartSeconds: requestedStartSeconds)
        }
        return .pending
    }

    func cancelPendingIO() {}
    func cancelPendingSeekIO() {}
}

/// Factory that constructs a `PCMAudioSource` for a given `PlaybackEngineSource` on the decode queue.
typealias PCMAudioSourceFactory = @Sendable (PlaybackEngineSource) -> any PCMAudioSource

/// Reusable non-interleaved 32-bit float PCM scratch storage and `AudioBufferList` view
/// owned strictly by a single serial decode queue (never shared across threads).
final class PCMScratchBuffer {
    private var storage: UnsafeMutablePointer<Float>?
    private var capacityFrames: Int = 0
    private var channelCount: Int = 0
    private var bufferList: UnsafeMutableAudioBufferListPointer?
    private var bufferListChannelCount: Int = 0

    deinit {
        release()
    }

    /// Ensures a reusable `AudioBufferList` header for `channels` without allocating float storage.
    func ensureBufferList(channels: Int) -> UnsafeMutableAudioBufferListPointer? {
        guard channels > 0 else { return nil }
        if let bufferList, bufferListChannelCount == channels {
            return bufferList
        }
        if storage != nil && channelCount != channels {
            release()
        } else if let existing = bufferList {
            free(existing.unsafeMutablePointer)
        }
        let allocated = AudioBufferList.allocate(maximumBuffers: channels)
        bufferList = allocated
        bufferListChannelCount = channels
        return allocated
    }

    func ensureCapacity(frames: Int, channels: Int) {
        guard frames > 0, channels > 0 else { return }
        if storage != nil, capacityFrames >= frames, channelCount == channels {
            return
        }
        release()
        let total = frames * channels
        let ptr = UnsafeMutablePointer<Float>.allocate(capacity: total)
        ptr.initialize(repeating: 0, count: total)
        storage = ptr
        capacityFrames = frames
        channelCount = channels
        bufferList = AudioBufferList.allocate(maximumBuffers: channels)
        bufferListChannelCount = channels
    }

    /// Configures `bufferList` pointers for `frames` samples across `channels` non-interleaved channels.
    func prepareBufferList(frames: Int, channels: Int) -> UnsafeMutablePointer<AudioBufferList>? {
        ensureCapacity(frames: frames, channels: channels)
        guard let storage, let bufferList else { return nil }
        let byteCount = UInt32(frames * MemoryLayout<Float>.size)
        for ch in 0..<channels {
            bufferList[ch] = AudioBuffer(
                mNumberChannels: 1,
                mDataByteSize: byteCount,
                mData: UnsafeMutableRawPointer(storage.advanced(by: ch * capacityFrames))
            )
        }
        return bufferList.unsafeMutablePointer
    }

    /// Copies `frameCount` samples per channel from `sourceChannels` into scratch memory and configures `bufferList`.
    func load(channels sourceChannels: [[Float]], frameCount: Int) -> UnsafeMutablePointer<AudioBufferList>? {
        let channels = sourceChannels.count
        guard channels > 0, frameCount > 0 else { return nil }
        ensureCapacity(frames: frameCount, channels: channels)
        guard let storage, let bufferList else { return nil }
        let floatSize = MemoryLayout<Float>.size
        let byteSize = UInt32(frameCount * floatSize)
        for ch in 0..<channels {
            let dst = storage.advanced(by: ch * capacityFrames)
            let available = min(frameCount, sourceChannels[ch].count)
            sourceChannels[ch].withUnsafeBufferPointer { src in
                if let base = src.baseAddress, available > 0 {
                    memcpy(dst, base, available * floatSize)
                }
            }
            if available < frameCount {
                memset(dst.advanced(by: available), 0, (frameCount - available) * floatSize)
            }
            bufferList[ch] = AudioBuffer(
                mNumberChannels: 1,
                mDataByteSize: byteSize,
                mData: UnsafeMutableRawPointer(dst)
            )
        }
        return bufferList.unsafeMutablePointer
    }

    /// Copies `frameCount` samples per channel out of scratch memory into Swift arrays.
    func copyChannels(frameCount: Int, channelCount channels: Int) -> [[Float]] {
        guard let storage, frameCount > 0, channels > 0 else { return [] }
        var result = Array(repeating: [Float](), count: channels)
        for ch in 0..<channels {
            let base = storage.advanced(by: ch * capacityFrames)
            result[ch] = Array(UnsafeBufferPointer(start: base, count: frameCount))
        }
        return result
    }

    func release() {
        if let storage {
            storage.deinitialize(count: capacityFrames * channelCount)
            storage.deallocate()
            self.storage = nil
        }
        if let bufferList {
            free(bufferList.unsafeMutablePointer)
            self.bufferList = nil
        }
        capacityFrames = 0
        channelCount = 0
        bufferListChannelCount = 0
    }
}
