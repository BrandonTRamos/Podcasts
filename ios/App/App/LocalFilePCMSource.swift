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
    private let scratch = PCMScratchBuffer()

    private let manifest: PreparedManifest?
    private var gapless: PreparedMP3Frames?

    init(url: URL, manifest: PreparedManifest? = nil) {
        self.manifest = manifest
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
            gapless = PreparedMP3Frames(manifest: manifest, rate: pcmFormat.sampleRate, fileURL: url,
                                        decodedFrames: lengthFrames)
            totalFrames = gapless?.count ?? lengthFrames
            duration = Double(totalFrames) / pcmFormat.sampleRate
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
        let leading = gapless?.leading ?? 0
        targetFrame = targetFrame > 0 ? targetFrame + leading : 0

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
        return .ready(actualSeconds: Double(max(0, currentMediaFrame - leading)) / format.sampleRate)
    }

    func read(maxFrames: Int) -> PCMSourceReadResult {
        guard let gapless else { return decode(maxFrames: maxFrames) }
        return gapless.read { decode(maxFrames: maxFrames) }
    }

    private func decode(maxFrames: Int) -> PCMSourceReadResult {
        guard let fileRef = extAudioFile, let format else {
            return .failure(Self.osStatusError(kAudioFileNotOpenError))
        }
        guard !isAtEOF else { return .eof }
        let requestedFrames = max(maxFrames, 1)
        let channels = Int(format.channelCount)
        let byteCount = UInt32(requestedFrames * MemoryLayout<Float>.size)

        if channels == 1, let abl = scratch.ensureBufferList(channels: 1) {
            var readStatus: OSStatus = noErr
            var ioFrames = UInt32(requestedFrames)
            let ch0 = [Float](unsafeUninitializedCapacity: requestedFrames) { buf, initializedCount in
                abl[0] = AudioBuffer(mNumberChannels: 1, mDataByteSize: byteCount, mData: buf.baseAddress)
                readStatus = ExtAudioFileRead(fileRef, &ioFrames, abl.unsafeMutablePointer)
                initializedCount = readStatus == noErr ? Int(ioFrames) : 0
            }
            guard readStatus == noErr else { return .failure(Self.osStatusError(readStatus)) }
            guard ioFrames > 0 else {
                isAtEOF = true
                return .eof
            }
            let startFrame = currentMediaFrame
            currentMediaFrame += Int64(ioFrames)
            return .frames(PCMChunk(channels: [ch0], mediaStartFrame: startFrame, format: format))
        }

        if channels == 2, let abl = scratch.ensureBufferList(channels: 2) {
            var readStatus: OSStatus = noErr
            var ioFrames = UInt32(requestedFrames)
            var ch1: [Float] = []
            let ch0 = [Float](unsafeUninitializedCapacity: requestedFrames) { buf0, count0 in
                ch1 = [Float](unsafeUninitializedCapacity: requestedFrames) { buf1, count1 in
                    abl[0] = AudioBuffer(mNumberChannels: 1, mDataByteSize: byteCount, mData: buf0.baseAddress)
                    abl[1] = AudioBuffer(mNumberChannels: 1, mDataByteSize: byteCount, mData: buf1.baseAddress)
                    readStatus = ExtAudioFileRead(fileRef, &ioFrames, abl.unsafeMutablePointer)
                    let written = readStatus == noErr ? Int(ioFrames) : 0
                    count0 = written
                    count1 = written
                }
            }
            guard readStatus == noErr else { return .failure(Self.osStatusError(readStatus)) }
            guard ioFrames > 0 else {
                isAtEOF = true
                return .eof
            }
            let startFrame = currentMediaFrame
            currentMediaFrame += Int64(ioFrames)
            return .frames(PCMChunk(channels: [ch0, ch1], mediaStartFrame: startFrame, format: format))
        }

        guard let bufferList = scratch.prepareBufferList(frames: requestedFrames, channels: channels) else {
            return .failure(Self.osStatusError(kAudio_ParamError))
        }

        var ioFrames = UInt32(requestedFrames)
        let readStatus = ExtAudioFileRead(fileRef, &ioFrames, bufferList)
        guard readStatus == noErr else {
            return .failure(Self.osStatusError(readStatus))
        }
        guard ioFrames > 0 else {
            isAtEOF = true
            return .eof
        }

        let framesRead = Int(ioFrames)
        let startFrame = currentMediaFrame
        let channelArrays = scratch.copyChannels(frameCount: framesRead, channelCount: channels)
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
        scratch.release()
        format = nil
        duration = nil
        isReady = false
        totalFrames = 0
        gapless = nil
        currentMediaFrame = 0
        isAtEOF = false
    }

    // MARK: - Helpers

    private static func osStatusError(_ status: OSStatus) -> NSError {
        NSError(domain: NSOSStatusErrorDomain, code: Int(status))
    }
}
