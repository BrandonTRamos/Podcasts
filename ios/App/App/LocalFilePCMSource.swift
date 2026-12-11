import AudioToolbox
import AVFoundation
import CoreAudioTypes
import Foundation

/// Offline local-file `PCMAudioSource` backed by Apple's `ExtAudioFile` (`AudioToolbox`).
///
/// Opens downloaded MP3, M4A/AAC, and CAF files offline in canonical non-interleaved 32-bit float PCM at the
/// file's native sample rate and channel count, reports exact duration, and seeks frame-accurately via
/// `ExtAudioFileSeek`. Designed to run strictly on `SampleBufferPlaybackEngine`'s dedicated background serial
/// decode queue (never on the main actor).
///
/// Compiles on both macOS (`AppTests`) and iOS (`App`) with zero `UIKit`, `Capacitor`, or `AVAudioSession` imports.
final class LocalFilePCMSource: PCMAudioSource {
    let url: URL

    private(set) var format: PCMFormat?
    private(set) var duration: Double?
    private(set) var isReady: Bool = false

    var onDataAvailable: (() -> Void)?
    var onDurationUpdated: ((Double) -> Void)?
    var onNetworkError: ((Failure) -> Void)?

    private var extAudioFile: ExtAudioFileRef?
    private var totalFrames: Int64 = 0
    private var currentMediaFrame: Int64 = 0
    private var isAtEOF: Bool = false

    /// Reusable non-interleaved scratch memory and `AudioBufferList` owned strictly on the decode queue.
    private var scratchStorage: UnsafeMutablePointer<Float>?
    private var scratchCapacityFrames: Int = 0
    private var scratchChannelCount: Int = 0
    private var readBufferList: UnsafeMutableAudioBufferListPointer?

    init(url: URL) {
        self.url = url
    }

    deinit {
        close()
    }

    func open(at seconds: Double) -> PCMSourceOpenResult {
        close()

        var fileRef: ExtAudioFileRef?
        let openStatus = ExtAudioFileOpenURL(url as CFURL, &fileRef)
        guard openStatus == noErr, let fileRef else {
            return .failure(Self.osStatusError(openStatus))
        }
        extAudioFile = fileRef

        // 1. Read the native file format so we decode at native sample rate & channel count (1:1 frame math).
        var fileASBD = AudioStreamBasicDescription()
        var fileASBDSize = UInt32(MemoryLayout<AudioStreamBasicDescription>.size)
        let fmtStatus = ExtAudioFileGetProperty(
            fileRef,
            kExtAudioFileProperty_FileDataFormat,
            &fileASBDSize,
            &fileASBD
        )
        guard fmtStatus == noErr else {
            close()
            return .failure(Self.osStatusError(fmtStatus))
        }

        let pcmFormat = PCMFormat(sampleRate: fileASBD.mSampleRate, channelCount: fileASBD.mChannelsPerFrame)
        guard pcmFormat.isValid else {
            close()
            return .failure(Self.osStatusError(kAudioFileUnsupportedDataFormatError))
        }

        // 2. Configure canonical non-interleaved 32-bit float PCM client output.
        var clientASBD = pcmFormat.float32NonInterleavedASBD
        let clientSize = UInt32(MemoryLayout<AudioStreamBasicDescription>.size)
        let setClientStatus = ExtAudioFileSetProperty(
            fileRef,
            kExtAudioFileProperty_ClientDataFormat,
            clientSize,
            &clientASBD
        )
        guard setClientStatus == noErr else {
            close()
            return .failure(Self.osStatusError(setClientStatus))
        }

        // 3. Query total frame length for exact duration.
        var lengthFrames: Int64 = 0
        var lengthSize = UInt32(MemoryLayout<Int64>.size)
        let lengthStatus = ExtAudioFileGetProperty(
            fileRef,
            kExtAudioFileProperty_FileLengthFrames,
            &lengthSize,
            &lengthFrames
        )
        if lengthStatus == noErr, lengthFrames > 0 {
            totalFrames = lengthFrames
            duration = Double(lengthFrames) / pcmFormat.sampleRate
        } else {
            totalFrames = 0
            duration = nil
        }

        format = pcmFormat
        isReady = true
        currentMediaFrame = 0
        isAtEOF = false

        let startSeconds = seconds.isFinite ? max(seconds, 0) : 0
        if startSeconds > 0 {
            switch seek(to: startSeconds) {
            case .ready(let actualSeconds):
                return .ready(format: pcmFormat, duration: duration, actualStartSeconds: actualSeconds)
            case .pending(let targetSeconds):
                return .ready(format: pcmFormat, duration: duration, actualStartSeconds: targetSeconds)
            case .fallback(let reason):
                close()
                return .fallback(reason)
            case .failure(let error):
                close()
                return .failure(error)
            }
        }

        return .ready(format: pcmFormat, duration: duration, actualStartSeconds: 0)
    }

    func seek(to seconds: Double) -> PCMSourceSeekResult {
        guard let fileRef = extAudioFile, let format else {
            return .failure(Self.osStatusError(kAudioFileNotOpenError))
        }
        let clampedSeconds = seconds.isFinite ? max(seconds, 0) : 0
        var targetFrame = Int64((clampedSeconds * format.sampleRate).rounded())
        if totalFrames > 0, targetFrame >= totalFrames {
            currentMediaFrame = totalFrames
            isAtEOF = true
            return .ready(actualSeconds: Double(totalFrames) / format.sampleRate)
        }
        targetFrame = max(targetFrame, 0)

        let seekStatus = ExtAudioFileSeek(fileRef, targetFrame)
        guard seekStatus == noErr else {
            return .failure(Self.osStatusError(seekStatus))
        }

        var toldFrame: Int64 = targetFrame
        let tellStatus = ExtAudioFileTell(fileRef, &toldFrame)
        if tellStatus == noErr, toldFrame >= 0 {
            currentMediaFrame = toldFrame
        } else {
            currentMediaFrame = targetFrame
        }
        isAtEOF = false
        return .ready(actualSeconds: Double(currentMediaFrame) / format.sampleRate)
    }

    func read(maxFrames: Int) -> PCMSourceReadResult {
        guard let fileRef = extAudioFile, let format else {
            return .failure(Self.osStatusError(kAudioFileNotOpenError))
        }
        guard !isAtEOF else { return .eof }
        let requestedFrames = max(maxFrames, 1)
        let channels = Int(format.channelCount)

        ensureScratchCapacity(frames: requestedFrames, channels: channels)
        guard let scratchStorage, let readBufferList else {
            return .failure(Self.osStatusError(kAudio_ParamError))
        }

        let byteCount = UInt32(requestedFrames * MemoryLayout<Float>.size)
        for ch in 0..<channels {
            readBufferList[ch] = AudioBuffer(
                mNumberChannels: 1,
                mDataByteSize: byteCount,
                mData: UnsafeMutableRawPointer(scratchStorage.advanced(by: ch * scratchCapacityFrames))
            )
        }

        var ioFrames = UInt32(requestedFrames)
        let readStatus = ExtAudioFileRead(fileRef, &ioFrames, readBufferList.unsafeMutablePointer)
        guard readStatus == noErr else {
            return .failure(Self.osStatusError(readStatus))
        }
        guard ioFrames > 0 else {
            isAtEOF = true
            return .eof
        }

        let framesRead = Int(ioFrames)
        let startFrame = currentMediaFrame
        var channelArrays = Array(repeating: [Float](), count: channels)
        for ch in 0..<channels {
            let base = scratchStorage.advanced(by: ch * scratchCapacityFrames)
            channelArrays[ch] = Array(UnsafeBufferPointer(start: base, count: framesRead))
        }
        currentMediaFrame += Int64(framesRead)
        return .frames(PCMChunk(channels: channelArrays, mediaStartFrame: startFrame, format: format))
    }

    func bufferedSeconds(from mediaSeconds: Double) -> Double? {
        guard let duration else { return nil }
        let position = mediaSeconds.isFinite ? max(mediaSeconds, 0) : 0
        return max(duration - position, 0)
    }

    func close() {
        if let fileRef = extAudioFile {
            _ = ExtAudioFileDispose(fileRef)
            extAudioFile = nil
        }
        releaseScratch()
        format = nil
        duration = nil
        isReady = false
        totalFrames = 0
        currentMediaFrame = 0
        isAtEOF = false
    }

    // MARK: - Helpers

    private func ensureScratchCapacity(frames: Int, channels: Int) {
        if scratchStorage != nil, scratchCapacityFrames >= frames, scratchChannelCount == channels {
            return
        }
        releaseScratch()
        let total = frames * channels
        let ptr = UnsafeMutablePointer<Float>.allocate(capacity: total)
        ptr.initialize(repeating: 0, count: total)
        scratchStorage = ptr
        scratchCapacityFrames = frames
        scratchChannelCount = channels
        readBufferList = AudioBufferList.allocate(maximumBuffers: channels)
    }

    private func releaseScratch() {
        if let scratchStorage {
            scratchStorage.deinitialize(count: scratchCapacityFrames * scratchChannelCount)
            scratchStorage.deallocate()
            self.scratchStorage = nil
        }
        if let readBufferList {
            free(readBufferList.unsafeMutablePointer)
            self.readBufferList = nil
        }
        scratchCapacityFrames = 0
        scratchChannelCount = 0
    }

    private static func osStatusError(_ status: OSStatus) -> NSError {
        NSError(domain: NSOSStatusErrorDomain, code: Int(status))
    }
}
