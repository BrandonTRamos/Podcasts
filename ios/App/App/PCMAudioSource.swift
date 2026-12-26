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

/// The worker decodes MP3s on FFmpeg's gapless timeline. Core Audio can instead
/// return whole MPEG packets. Normalize before seeking, buffering or applying cuts,
/// and only when the recorded duration corroborates the encoder's exact bounds.
struct PreparedMP3Frames {
    let tagFrames: Int64
    let leading: Int64
    let count: Int64
    private let decodedEnd: Int64

    init?(manifest: PreparedManifest?, rate: Double, cache: ProgressiveHTTPByteSource, firstPacket: Data?) {
        guard let manifest, manifest.format == "MP3", let firstPacket else { return nil }
        self.init(duration: manifest.durationSeconds, rate: rate, decoder: .packets(firstPacket)) { offset in
            guard cache.availableBytes(from: offset) > 0,
                  case .bytes(let data) = cache.readCached(at: offset, maxLength: 4096) else { return nil }
            return data
        }
    }

    init?(manifest: PreparedManifest?, rate: Double, fileURL: URL, decodedFrames: Int64) {
        guard let manifest, manifest.format == "MP3", let file = try? FileHandle(forReadingFrom: fileURL) else { return nil }
        defer { try? file.close() }
        self.init(duration: manifest.durationSeconds, rate: rate, decoder: .file(decodedFrames)) { offset in
            do {
                try file.seek(toOffset: UInt64(offset))
                return try file.read(upToCount: 4096)
            } catch { return nil }
        }
    }

    private enum Decoder {
        case file(Int64)
        case packets(Data)
    }

    private init?(duration: Double, rate: Double, decoder: Decoder, read: (Int64) -> Data?) {
        guard let frame = Self.firstFrame(read), frame.count >= 12,
              frame[0] == 0xff, frame[1] & 0xe6 == 0xe2, frame[1] & 0x18 != 8 else { return nil }
        let mpeg1 = frame[1] & 0x18 == 0x18
        let mono = frame[3] & 0xc0 == 0xc0
        let tag = 4 + (mpeg1 ? (mono ? 17 : 32) : (mono ? 9 : 17))
        guard frame.count >= tag + 12,
              ["Xing", "Info"].contains(String(decoding: frame[tag..<(tag + 4)], as: UTF8.self)) else { return nil }
        let flags = frame[tag + 7]
        guard flags & 1 != 0 else { return nil }
        let packets = frame[(tag + 8)..<(tag + 12)].reduce(Int64(0)) { ($0 << 8) + Int64($1) }
        let samplesPerPacket: Int64 = mpeg1 ? 1152 : 576
        let raw = packets * samplesPerPacket
        var encoder = tag + 12
        if flags & 2 != 0 { encoder += 4 }   // stream size
        if flags & 4 != 0 { encoder += 100 } // seek table
        if flags & 8 != 0 { encoder += 4 }   // quality
        // FFmpeg always discards the tag packet, but only interprets the
        // two 12-bit delay fields for recognized encoders (libavformat/mp3dec.c).
        var priming: Int64 = 0, padding: Int64 = 0
        if frame.count >= encoder + 24,
           ["LAME", "Lavc", "Lavf"].contains(String(decoding: frame[encoder..<(encoder + 4)], as: UTF8.self)) {
            let delays = frame[(encoder + 21)..<(encoder + 24)].reduce(Int64(0)) { ($0 << 8) + Int64($1) }
            priming = (delays >> 12) + 529
            padding = (delays & 4095) - 529
        }
        count = raw - priming - padding
        guard padding >= 0, count > 0, abs(Double(count) / rate - duration) <= 1 / 16_000 + 1 / rate else { return nil }

        switch decoder {
        case .file(let decodedFrames):
            // ExtAudioFile may have already removed the padding.
            guard decodedFrames == raw else { return nil }
            tagFrames = 0
            leading = priming
        case .packets(let firstPacket):
            // AudioConverter gets whole packets. Some parsers pass through
            // the Xing packet as well, so check the actual first packet.
            tagFrames = firstPacket.starts(with: frame.prefix(tag + 12)) ? samplesPerPacket : 0
            leading = priming + tagFrames
        }
        decodedEnd = leading + count + padding
    }

    private static func firstFrame(_ read: (Int64) -> Data?) -> Data? {
        var offset: Int64 = 0
        var tags = 0, padding = 0
        while let header = read(offset), !header.isEmpty {
            if header.count >= 10, header.starts(with: "ID3".utf8) {
                tags += 1
                guard tags <= 32 else { return nil }
                let footer = header[3] == 4 && header[5] & 0x10 != 0
                offset += (footer ? 20 : 10) + header[6..<10].reduce(Int64(0)) { ($0 << 7) + Int64($1 & 127) }
            } else if tags > 0, header.first == 0 {
                let zeros = header.prefix(while: { $0 == 0 }).count
                padding += zeros
                guard padding <= 64 * 1024 else { return nil }
                offset += Int64(zeros)
            } else {
                return header
            }
        }
        return nil
    }

    func read(exact: Bool = true, from firstFrame: Int64 = 0, _ pull: () -> PCMSourceReadResult) -> PCMSourceReadResult {
        // An estimated byte offset supplies only an approximate media clock.
        // Never truncate, skip priming or reject the tail on that clock.
        guard exact else { return pull() }
        while true {
            let result = pull()
            guard case .frames(let chunk) = result else { return result }
            let start = max(leading + firstFrame, chunk.mediaStartFrame)
            let end = min(leading + count, chunk.mediaEndFrame)
            // Drain padding through real EOF. If the packet count was wrong,
            // refuse the cut and let the standard engine recover.
            guard chunk.mediaEndFrame <= decodedEnd else { return .fallback(.decoderFailure) }
            guard start < end else { continue }
            let range = Int(start - chunk.mediaStartFrame)..<Int(end - chunk.mediaStartFrame)
            let channels = range.count == chunk.frameCount ? chunk.channels : chunk.channels.map { Array($0[range]) }
            return .frames(PCMChunk(channels: channels, mediaStartFrame: start - leading, format: chunk.format))
        }
    }
}

/// A parser may successfully return an estimated offset. Only a confirmed
/// packet position is safe for cuts or checking the decoder's exact end.
struct StreamPacketSeek {
    let offset: Int64
    let exact: Bool

    init?(reported: Int64?, estimated: Bool, packetSeconds: Double, bitRate: UInt32,
          dataOffset: Int64, total: Int64?, duration: Double?) {
        if let reported, reported >= 0 {
            offset = dataOffset + reported
            // A rewind to packet zero at the audio origin needs no byte estimate.
            // A zero offset for any later packet is still only a guess.
            exact = !estimated || (packetSeconds == 0 && reported == 0)
        } else if packetSeconds == 0 {
            offset = dataOffset
            exact = true
        } else if bitRate > 0 {
            offset = dataOffset + Int64((packetSeconds * Double(bitRate) / 8).rounded())
            exact = false
        } else if let total, let duration, duration > 0 {
            let bytes = Double(max(0, total - dataOffset)) * min(packetSeconds / duration, 1)
            offset = dataOffset + Int64(bytes.rounded())
            exact = false
        } else {
            return nil
        }
    }
}

/// Count compressed frames before handing them to AudioConverter. On an early prepared
/// resume the parser starts at byte zero, so this count stays independent of MP3 bitrate.
struct StreamPacketQueue {
    struct QueuedPacket {
        let data: Data
        let framesPerPacket: UInt32
    }

    private var packetQueue: [QueuedPacket] = []
    private var packetReadIndex = 0
    private var contiguous = true
    private(set) var queuedFrames: UInt64 = 0

    mutating func clear(keepingCapacity: Bool = true) {
        packetQueue.removeAll(keepingCapacity: keepingCapacity)
        packetReadIndex = 0
        contiguous = true
        queuedFrames = 0
    }

    var isEmpty: Bool { packetReadIndex >= packetQueue.count }
    var firstData: Data? { packetQueue.first?.data }
    var count: Int { packetQueue.count - packetReadIndex }

    mutating func append(
        inputASBD: AudioStreamBasicDescription,
        numberBytes: UInt32,
        numberPackets: UInt32,
        inputData: UnsafeRawPointer,
        packetDescriptions: UnsafeMutablePointer<AudioStreamPacketDescription>?
    ) {
        guard numberBytes > 0, numberPackets > 0 else { return }

        // The parser owns inputData only for this callback. Keep one owned copy
        // of the batch and slice it into packets for the converter.
        let batch = Data(bytes: inputData, count: Int(numberBytes))
        let fixedSize = inputASBD.mBytesPerPacket > 0
            ? Int(inputASBD.mBytesPerPacket) : Int(numberBytes / numberPackets)
        for i in 0..<Int(numberPackets) {
            let start: Int
            let size: Int
            var frames = inputASBD.mFramesPerPacket
            if let packetDescriptions {
                let desc = packetDescriptions[i]
                start = Int(desc.mStartOffset)
                size = Int(desc.mDataByteSize)
                guard start >= 0, size > 0, start <= batch.count - size else {
                    contiguous = false
                    continue
                }
                if desc.mVariableFramesInPacket > 0 { frames = desc.mVariableFramesInPacket }
            } else {
                start = i * fixedSize
                size = min(fixedSize, batch.count - start)
                guard size > 0 else {
                    contiguous = false
                    break
                }
            }
            packetQueue.append(QueuedPacket(data: batch[start..<(start + size)], framesPerPacket: frames))
            queuedFrames += UInt64(frames)
        }
    }

    mutating func popFirst() -> QueuedPacket? {
        guard !isEmpty else { return nil }
        let packet = packetQueue[packetReadIndex]
        // Release the consumed batch slice immediately instead of pinning it until compaction.
        packetQueue[packetReadIndex] = QueuedPacket(data: Data(), framesPerPacket: 0)
        packetReadIndex += 1
        queuedFrames -= UInt64(packet.framesPerPacket)
        if packetReadIndex > 64 && packetReadIndex * 2 >= packetQueue.count {
            packetQueue.removeFirst(packetReadIndex)
            packetReadIndex = 0
        }

        return packet
    }

    /// Keep a second of whole packets for MP3 reservoir and synthesis warmup.
    /// Only a contiguous, unconsumed run from the actual origin can establish a position.
    mutating func startFrame(for target: Int64, sampleRate: Double) -> Int64? {
        guard target >= 0, contiguous, packetReadIndex == 0, UInt64(target) < queuedFrames,
              let frames = packetQueue.first?.framesPerPacket, frames == 1152 || frames == 576,
              packetQueue.allSatisfy({ $0.framesPerPacket == frames }) else { return nil }
        let limit = target - Int64(sampleRate)
        var start: Int64 = 0
        while !isEmpty, start + Int64(packetQueue[packetReadIndex].framesPerPacket) <= limit,
              let packet = popFirst() {
            start += Int64(packet.framesPerPacket)
        }
        return start
    }
}

/// One fixed startup budget, even when a slow stream wakes the open repeatedly.
/// Network callbacks only request another poll on the decode queue.
final class PreparedMP3Start {
    private var deadline: DispatchTime?
    private var wakeup: DispatchWorkItem?

    static let chunkBytes = 16 * 1024

    static func supports(_ seconds: Double, manifest: PreparedManifest) -> Bool {
        guard seconds > 0, seconds <= 120, seconds < manifest.durationSeconds else { return false }
        if manifest.timeline != nil { return seconds <= 90 }
        guard let last = manifest.intervals.last else { return false }
        // Preserve the original exact window. Scan farther only if a cut is still possible.
        return seconds <= 90 || seconds < last.end
    }

    /// A seek only scans the prefix that was already cached. Opening may wait once.
    /// Return nil to finish normally or use the ordinary packet seek if the prefix fell short.
    func scan(cache: ProgressiveHTTPByteSource, through target: Int64, cachedEnd: Int64?,
              progress: () -> (Int64, UInt64, Int), wake: @escaping () -> Void,
              parse: (Data) -> Bool) -> PCMSourceOpenResult? {
        while true {
            let (offset, frames, packets) = progress()
            guard frames <= UInt64(target), offset < (cachedEnd ?? Int64.max),
                  canParse(offset: offset, packets: packets, wake: wake) else { return nil }
            switch cache.readCached(at: offset, maxLength: Self.chunkBytes) {
            case .bytes(let bytes):
                guard !bytes.isEmpty, parse(bytes) else { return .fallback(.decoderFailure) }
            case .waiting: return cachedEnd == nil ? .pending : nil
            case .eof: return nil
            case .fallback(let reason): return .fallback(reason)
            case .failure(let error): return .failure(error)
            }
        }
    }

    private func canParse(offset: Int64, packets: Int, wake: @escaping () -> Void) -> Bool {
        guard offset <= 3 * 1024 * 1024 - Self.chunkBytes, packets < 8192 else { return false }
        if let deadline { return DispatchTime.now() < deadline }
        // Two minutes at 160 kbps fit in ten 256 KiB responses. All share one deadline.
        let limit = DispatchTime.now() + 4
        deadline = limit
        let work = DispatchWorkItem(block: wake)
        wakeup = work
        DispatchQueue.global().asyncAfter(deadline: limit, execute: work)
        return true
    }

    func reset() {
        wakeup?.cancel()
        wakeup = nil
        deadline = nil
    }

    deinit { wakeup?.cancel() }
}

extension PCMChunk {
    /// Untagged streams have no encoder delay, but still need to trim the decoder warmup.
    static func read(from frame: Int64, _ pull: () -> PCMSourceReadResult) -> PCMSourceReadResult {
        while true {
            let input = pull()
            guard case .frames(let chunk) = input else { return input }
            if chunk.mediaEndFrame <= frame { continue }
            guard chunk.mediaStartFrame < frame else { return input }
            let skip = Int(frame - chunk.mediaStartFrame)
            return .frames(PCMChunk(channels: chunk.channels.map { Array($0.dropFirst(skip)) },
                                    mediaStartFrame: frame, format: chunk.format))
        }
    }
}
