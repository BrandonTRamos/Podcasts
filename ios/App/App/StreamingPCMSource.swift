import AudioToolbox
import AVFoundation
import CoreAudioTypes
import Foundation

/// Progressive HTTP streaming `PCMAudioSource` backed by `ProgressiveHTTPByteSource`, Apple's
/// `AudioFileStream` + `AudioConverter` (for CBR MP3, VBR MP3, fast-start M4A/AAC, and ADTS AAC),
/// and a one-shot `AudioFileOpenWithCallbacks` + `ExtAudioFileWrapAudioFileID` path for non-optimized
/// M4A files whose `moov` atom sits at EOF when byte-range requests and `Content-Length` are available.
///
/// Signals immediate silent fallback to `AVQueuePlayer` for HLS playlists, non-audio MIME types,
/// unparseable containers, and non-optimized M4As on non-Range hosts.
///
/// Designed to run strictly on `SampleBufferPlaybackEngine`'s dedicated background serial decode queue.
/// Compiles on both macOS (`AppTests`) and iOS (`App`) with zero `UIKit`, `Capacitor`, or `AVAudioSession` imports.
final class StreamingPCMSource: PCMAudioSource {
    /// Initial bytes buffered before beginning `AudioFileStream` header/frame parsing (or EOF if file is smaller).
    static let defaultStartupBytesThreshold: Int = 32 * 1024
    private static let parseChunkBytes: Int = 16 * 1024
    private static let needMoreDataStatus: OSStatus = -20_001
    private static let maxDecodeIterations: Int = 32

    private enum Mode {
        case opening
        case audioFileStream
        case callbackExtAudioFile
    }

    private struct QueuedPacket {
        let data: Data
        let framesPerPacket: UInt32
    }

    let url: URL
    let byteSource: ProgressiveHTTPByteSource
    private let startupBytesThreshold: Int
    private let callbackReadTimeout: TimeInterval

    private(set) var format: PCMFormat?
    private(set) var duration: Double?
    private(set) var isReady: Bool = false

    var onDataAvailable: (() -> Void)?
    var onDurationUpdated: ((Double) -> Void)?
    var onNetworkError: ((Failure) -> Void)?

    private var mode: Mode = .opening
    private var requestedStartSeconds: Double = 0
    private var isClosed: Bool = false
    private var isAtEOF: Bool = false
    private var currentMediaFrame: Int64 = 0

    // MARK: - Mode A (`AudioFileStream` + `AudioConverter`) state

    private var fileStreamID: AudioFileStreamID?
    private var activeFileTypeHint: AudioFileTypeID = 0
    private var didRetryWithoutHint: Bool = false
    private var streamReadyToProducePackets: Bool = false
    private var inputASBD = AudioStreamBasicDescription()
    private var magicCookie = Data()
    private var dataOffset: Int64 = 0
    private var audioDataByteCount: UInt64 = 0
    private var audioDataPacketCount: UInt64 = 0
    private var bitRate: UInt32 = 0
    private var parseByteOffset: Int64 = 0
    private var nextParseNeedsDiscontinuity: Bool = false
    private var isStreamAtEOF: Bool = false

    private var packetQueue: [QueuedPacket] = []
    private var packetReadIndex: Int = 0

    private var audioConverter: AudioConverterRef?
    private var converterInputBuffer: UnsafeMutableRawPointer?
    private var converterInputCapacity: Int = 0
    private var converterPacketDescPtr: UnsafeMutablePointer<AudioStreamPacketDescription>?

    // MARK: - Mode B (non-optimized M4A via `AudioFileOpenWithCallbacks` + `ExtAudioFile`) state

    private var callbackAudioFileID: AudioFileID?
    private var callbackExtAudioFile: ExtAudioFileRef?
    private var callbackTotalFrames: Int64 = 0
    private var callbackReadError: Error?
    private var callbackFallbackReason: PlaybackEngineFallbackReason?

    // MARK: - Shared non-interleaved Float32 output scratch storage

    private var scratchStorage: UnsafeMutablePointer<Float>?
    private var scratchCapacityFrames: Int = 0
    private var scratchChannelCount: Int = 0
    private var readBufferList: UnsafeMutableAudioBufferListPointer?

    init(
        url: URL,
        transport: any HTTPByteTransport = URLSessionHTTPByteTransport.shared,
        cacheDirectory: URL = StreamCacheStorage.defaultDirectory,
        startupBytesThreshold: Int = StreamingPCMSource.defaultStartupBytesThreshold,
        callbackReadTimeout: TimeInterval = 15.0
    ) {
        self.url = url
        self.byteSource = ProgressiveHTTPByteSource(
            url: url,
            transport: transport,
            cacheDirectory: cacheDirectory
        )
        self.startupBytesThreshold = max(startupBytesThreshold, 1)
        self.callbackReadTimeout = max(callbackReadTimeout, 0.2)
    }

    deinit {
        close()
    }

    // MARK: - PCMAudioSource

    func open(at seconds: Double) -> PCMSourceOpenResult {
        if PlaybackEngineSupport.isHLSURL(url) {
            return .fallback(.hlsStream)
        }
        guard url.scheme?.lowercased() == "https" else {
            return .failure(URLError(.appTransportSecurityRequiresSecureConnection))
        }

        requestedStartSeconds = seconds.isFinite ? max(seconds, 0) : 0
        isClosed = false
        isAtEOF = false
        mode = .opening

        byteSource.onBytesAvailable = { [weak self] in
            self?.onDataAvailable?()
        }
        byteSource.onNetworkError = { [weak self] failure in
            self?.onNetworkError?(failure)
        }
        byteSource.start()

        return pollOpen(requestedStartSeconds: requestedStartSeconds)
    }

    func pollOpen(requestedStartSeconds: Double) -> PCMSourceOpenResult {
        guard !isClosed else {
            return .failure(URLError(.cancelled))
        }
        if isReady, let format {
            return .ready(format: format, duration: duration, actualStartSeconds: Double(currentMediaFrame) / format.sampleRate)
        }
        if requestedStartSeconds.isFinite {
            self.requestedStartSeconds = max(requestedStartSeconds, 0)
        }

        if let reason = byteSource.fallbackReason {
            close()
            return .fallback(reason)
        }

        let initialAvailable = byteSource.availableBytes(from: 0)
        let eof = byteSource.isAtSequentialEOF
        if initialAvailable == 0 {
            if let error = byteSource.terminalError {
                close()
                return .failure(error)
            }
            if eof {
                close()
                return .fallback(.unsupportedFormat)
            }
            return .pending
        }

        // Wait until initial startup window (~32 KB) or EOF arrives before opening/parsing the stream.
        if fileStreamID == nil && initialAvailable < Int64(startupBytesThreshold) && !eof {
            if let error = byteSource.terminalError {
                close()
                return .failure(error)
            }
            return .pending
        }

        // Open `AudioFileStream` on first startup threshold arrival.
        if fileStreamID == nil {
            let hint = Self.fileTypeHint(contentType: byteSource.contentType, url: byteSource.finalURL)
            if !openAudioFileStream(hint: hint) {
                if hint == 0 || !openAudioFileStream(hint: 0) {
                    close()
                    return .fallback(.unsupportedFormat)
                }
            }
        }

        // Feed available bytes sequentially until `AudioFileStream` is ready to produce packets
        // (or reports `kAudioFileStreamError_NotOptimized` for a moov-at-EOF M4A).
        while !streamReadyToProducePackets {
            switch byteSource.readCached(at: parseByteOffset, maxLength: Self.parseChunkBytes) {
            case .bytes(let chunk):
                let parseStatus = parseStreamBytes(chunk, isDiscontinuity: false)
                if parseStatus == noErr {
                    parseByteOffset += Int64(chunk.count)
                    continue
                }
                if parseStatus == kAudioFileStreamError_NotOptimized {
                    return transitionToNonOptimizedM4A()
                }
                // If we guessed a wrong file type hint (e.g. mislabeled MIME type), retry once with auto-detect (0).
                if !didRetryWithoutHint && activeFileTypeHint != 0 {
                    didRetryWithoutHint = true
                    closeAudioFileStreamOnly()
                    parseByteOffset = 0
                    if openAudioFileStream(hint: 0) {
                        continue
                    }
                }
                close()
                return .fallback(.unsupportedFormat)

            case .waiting:
                return .pending

            case .eof:
                if !streamReadyToProducePackets {
                    close()
                    return .fallback(.unsupportedFormat)
                }

            case .fallback(let reason):
                close()
                return .fallback(reason)

            case .failure(let error):
                close()
                return .failure(error)
            }
        }

        // `AudioFileStream` is ready! Create `AudioConverter` and finalize open.
        guard let outputFormat = buildOutputFormatAndConverter() else {
            close()
            return .fallback(.decoderFailure)
        }

        format = outputFormat
        refreshDurationEstimate(notifyIfChanged: false)
        mode = .audioFileStream
        isReady = true
        currentMediaFrame = 0
        isAtEOF = false

        if self.requestedStartSeconds > 0 {
            switch seek(to: self.requestedStartSeconds) {
            case .ready(let actual):
                return .ready(format: outputFormat, duration: duration, actualStartSeconds: actual)
            case .pending(let target):
                return .ready(format: outputFormat, duration: duration, actualStartSeconds: target)
            case .fallback(let reason):
                close()
                return .fallback(reason)
            case .failure(let error):
                close()
                return .failure(error)
            }
        }

        return .ready(format: outputFormat, duration: duration, actualStartSeconds: 0)
    }

    func seek(to seconds: Double) -> PCMSourceSeekResult {
        guard !isClosed, isReady, let format else {
            return .failure(Self.osStatusError(kAudioFileNotOpenError))
        }
        let clampedSeconds = seconds.isFinite ? max(seconds, 0) : 0

        switch mode {
        case .opening:
            return .pending(targetSeconds: clampedSeconds)

        case .audioFileStream:
            return seekAudioFileStream(to: clampedSeconds, format: format)

        case .callbackExtAudioFile:
            return seekCallbackExtAudioFile(to: clampedSeconds, format: format)
        }
    }

    func read(maxFrames: Int) -> PCMSourceReadResult {
        guard !isClosed, isReady, let format else {
            return .failure(Self.osStatusError(kAudioFileNotOpenError))
        }
        guard !isAtEOF else { return .eof }

        switch mode {
        case .opening:
            return .waiting
        case .audioFileStream:
            return readFromAudioFileStream(maxFrames: max(maxFrames, 1), format: format)
        case .callbackExtAudioFile:
            return readFromCallbackExtAudioFile(maxFrames: max(maxFrames, 1), format: format)
        }
    }

    func bufferedSeconds(from mediaSeconds: Double) -> Double? {
        guard isReady else { return nil }
        let position = mediaSeconds.isFinite ? max(mediaSeconds, 0) : 0
        if byteSource.isAtSequentialEOF, let duration {
            return max(duration - position, 0)
        }
        switch mode {
        case .opening:
            return nil
        case .audioFileStream:
            let bytesAhead = byteSource.availableBytes(from: parseByteOffset)
            let queuedFrames = queuedPacketFrames()
            let queuedSec = format.map { Double(queuedFrames) / $0.sampleRate } ?? 0
            if bitRate > 0 {
                return queuedSec + (Double(bytesAhead) * 8.0) / Double(bitRate)
            }
            if let total = byteSource.totalLength, let duration, duration > 0 {
                let audioBytes = max(total - dataOffset, 1)
                return queuedSec + (Double(bytesAhead) / Double(audioBytes)) * duration
            }
            return queuedSec > 0 ? queuedSec : nil
        case .callbackExtAudioFile:
            guard let total = byteSource.totalLength, total > 0, let duration, duration > 0 else { return nil }
            let cachedRatio = min(Double(byteSource.totalCachedBytes) / Double(total), 1.0)
            return max(cachedRatio * duration - position, 0)
        }
    }

    func cancelPendingIO() {
        byteSource.cancelAll()
    }

    func cancelPendingSeekIO() {
        byteSource.cancelPendingRange()
    }

    func close() {
        isClosed = true
        byteSource.close()
        closeAudioFileStreamOnly()
        closeAudioConverter()
        closeCallbackExtAudioFile()
        releaseScratch()
        format = nil
        duration = nil
        isReady = false
        isAtEOF = false
        currentMediaFrame = 0
        mode = .opening
    }

    // MARK: - Mode A (`AudioFileStream` + `AudioConverter`) implementation

    private func openAudioFileStream(hint: AudioFileTypeID) -> Bool {
        var streamID: AudioFileStreamID?
        let status = AudioFileStreamOpen(
            Unmanaged.passUnretained(self).toOpaque(),
            Self.propertyListenerProc,
            Self.packetsProc,
            hint,
            &streamID
        )
        guard status == noErr, let streamID else {
            return false
        }
        fileStreamID = streamID
        activeFileTypeHint = hint
        streamReadyToProducePackets = false
        inputASBD = AudioStreamBasicDescription()
        magicCookie = Data()
        dataOffset = 0
        audioDataByteCount = 0
        audioDataPacketCount = 0
        bitRate = 0
        packetQueue.removeAll(keepingCapacity: true)
        packetReadIndex = 0
        return true
    }

    private func closeAudioFileStreamOnly() {
        if let streamID = fileStreamID {
            _ = AudioFileStreamClose(streamID)
            fileStreamID = nil
        }
        streamReadyToProducePackets = false
        packetQueue.removeAll(keepingCapacity: false)
        packetReadIndex = 0
    }

    private func closeAudioConverter() {
        if let converter = audioConverter {
            _ = AudioConverterDispose(converter)
            audioConverter = nil
        }
        if let buf = converterInputBuffer {
            buf.deallocate()
            converterInputBuffer = nil
            converterInputCapacity = 0
        }
        if let desc = converterPacketDescPtr {
            desc.deallocate()
            converterPacketDescPtr = nil
        }
    }

    private func parseStreamBytes(_ data: Data, isDiscontinuity: Bool) -> OSStatus {
        guard let streamID = fileStreamID, !data.isEmpty else { return noErr }
        let flags: AudioFileStreamParseFlags = isDiscontinuity ? .discontinuity : AudioFileStreamParseFlags(rawValue: 0)
        return data.withUnsafeBytes { rawBuf in
            guard let base = rawBuf.baseAddress else { return noErr }
            return AudioFileStreamParseBytes(streamID, UInt32(data.count), base, flags)
        }
    }

    private func buildOutputFormatAndConverter() -> PCMFormat? {
        guard let streamID = fileStreamID else { return nil }
        refreshStreamMetadata(from: streamID)

        let outFormat = PCMFormat(sampleRate: inputASBD.mSampleRate, channelCount: inputASBD.mChannelsPerFrame)
        guard outFormat.isValid else { return nil }

        closeAudioConverter()
        var inASBD = inputASBD
        var outASBD = outFormat.float32NonInterleavedASBD
        var converter: AudioConverterRef?
        let status = AudioConverterNew(&inASBD, &outASBD, &converter)
        guard status == noErr, let converter else {
            return nil
        }
        if !magicCookie.isEmpty {
            _ = magicCookie.withUnsafeBytes { raw in
                guard let base = raw.baseAddress else { return noErr }
                return AudioConverterSetProperty(
                    converter,
                    kAudioConverterDecompressionMagicCookie,
                    UInt32(magicCookie.count),
                    base
                )
            }
        }
        audioConverter = converter
        let descPtr = UnsafeMutablePointer<AudioStreamPacketDescription>.allocate(capacity: 1)
        descPtr.initialize(to: AudioStreamPacketDescription())
        converterPacketDescPtr = descPtr
        return outFormat
    }

    private func seekAudioFileStream(to targetSeconds: Double, format: PCMFormat) -> PCMSourceSeekResult {
        guard let streamID = fileStreamID, let converter = audioConverter else {
            return .failure(Self.osStatusError(kAudioFileNotOpenError))
        }

        if let duration, duration > 0, targetSeconds >= duration {
            isAtEOF = true
            isStreamAtEOF = true
            packetQueue.removeAll(keepingCapacity: true)
            packetReadIndex = 0
            currentMediaFrame = Int64((duration * format.sampleRate).rounded())
            return .ready(actualSeconds: duration)
        }

        let framesPerPacket = Double(max(inputASBD.mFramesPerPacket, 1))
        let targetFrame = Int64((targetSeconds * format.sampleRate).rounded())
        let targetPacket = max(Int64((Double(targetFrame) / framesPerPacket).rounded(.down)), 0)

        var outByteOffset: Int64 = 0
        var seekFlags = AudioFileStreamSeekFlags(rawValue: 0)
        let seekStatus = AudioFileStreamSeek(streamID, targetPacket, &outByteOffset, &seekFlags)

        let absByteOffset: Int64
        let actualStartSeconds: Double

        if seekStatus == noErr, outByteOffset >= 0 {
            absByteOffset = dataOffset + outByteOffset
            actualStartSeconds = Double(targetPacket) * framesPerPacket / format.sampleRate
        } else if targetSeconds == 0 {
            absByteOffset = dataOffset
            actualStartSeconds = 0
        } else if bitRate > 0 {
            let estimatedDataOffset = Int64((targetSeconds * Double(bitRate) / 8.0).rounded())
            absByteOffset = dataOffset + max(estimatedDataOffset, 0)
            actualStartSeconds = Double(targetPacket) * framesPerPacket / format.sampleRate
        } else if let total = byteSource.totalLength, let duration, duration > 0 {
            let audioBytes = max(total - dataOffset, 0)
            let estimatedDataOffset = Int64((Double(audioBytes) * min(targetSeconds / duration, 1.0)).rounded())
            absByteOffset = dataOffset + max(estimatedDataOffset, 0)
            actualStartSeconds = Double(targetPacket) * framesPerPacket / format.sampleRate
        } else {
            return .fallback(.unsupportedRangeSeek)
        }

        if let total = byteSource.totalLength, absByteOffset >= total {
            let endSec = duration ?? actualStartSeconds
            isAtEOF = true
            isStreamAtEOF = true
            packetQueue.removeAll(keepingCapacity: true)
            packetReadIndex = 0
            currentMediaFrame = Int64((endSec * format.sampleRate).rounded())
            return .ready(actualSeconds: endSec)
        }

        // Reset packet queue & AudioConverter, and flag next parse as discontinuity.
        packetQueue.removeAll(keepingCapacity: true)
        packetReadIndex = 0
        _ = AudioConverterReset(converter)
        parseByteOffset = max(absByteOffset, dataOffset)
        nextParseNeedsDiscontinuity = true
        isStreamAtEOF = false
        isAtEOF = false
        currentMediaFrame = Int64((actualStartSeconds * format.sampleRate).rounded())

        switch byteSource.prepareForRead(at: parseByteOffset) {
        case .cached:
            return .ready(actualSeconds: actualStartSeconds)
        case .rangeRequested, .waitingForSequential:
            return .pending(targetSeconds: actualStartSeconds)
        case .eof:
            isAtEOF = true
            isStreamAtEOF = true
            return .ready(actualSeconds: actualStartSeconds)
        case .fallback(let reason):
            return .fallback(reason)
        case .failure(let error):
            return .failure(error)
        }
    }

    private func readFromAudioFileStream(maxFrames: Int, format: PCMFormat) -> PCMSourceReadResult {
        guard let converter = audioConverter else {
            return .failure(Self.osStatusError(kAudioFileNotOpenError))
        }
        let channels = Int(format.channelCount)
        ensureScratchCapacity(frames: maxFrames, channels: channels)
        guard let scratchStorage, let readBufferList else {
            return .failure(Self.osStatusError(kAudio_ParamError))
        }

        var iteration = 0
        while iteration < Self.maxDecodeIterations {
            iteration += 1

            // Ensure packets are queued (or EOF reached) before pulling from AudioConverter.
            if packetReadIndex >= packetQueue.count && !isStreamAtEOF {
                switch feedMoreStreamPackets() {
                case .producedPackets:
                    break
                case .waiting:
                    return .waiting
                case .eof:
                    isStreamAtEOF = true
                case .fallback(let reason):
                    return .fallback(reason)
                case .failure(let error):
                    return .failure(error)
                }
            }

            let byteCount = UInt32(maxFrames * MemoryLayout<Float>.size)
            for ch in 0..<channels {
                readBufferList[ch] = AudioBuffer(
                    mNumberChannels: 1,
                    mDataByteSize: byteCount,
                    mData: UnsafeMutableRawPointer(scratchStorage.advanced(by: ch * scratchCapacityFrames))
                )
            }

            var ioFrames = UInt32(maxFrames)
            let status = AudioConverterFillComplexBuffer(
                converter,
                Self.converterInputProc,
                Unmanaged.passUnretained(self).toOpaque(),
                &ioFrames,
                readBufferList.unsafeMutablePointer,
                nil
            )

            if ioFrames > 0 {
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

            if status == Self.needMoreDataStatus {
                if isStreamAtEOF {
                    isAtEOF = true
                    return .eof
                }
                // Feed more bytes from cache and loop once more.
                continue
            }

            if status == noErr {
                if isStreamAtEOF {
                    isAtEOF = true
                    return .eof
                }
                continue
            }

            return .failure(Self.osStatusError(status))
        }

        return isStreamAtEOF ? .eof : .waiting
    }

    private enum FeedOutcome {
        case producedPackets
        case waiting
        case eof
        case fallback(PlaybackEngineFallbackReason)
        case failure(Error)
    }

    private func feedMoreStreamPackets() -> FeedOutcome {
        var reads = 0
        while packetReadIndex >= packetQueue.count && reads < Self.maxDecodeIterations {
            reads += 1
            switch byteSource.readCached(at: parseByteOffset, maxLength: Self.parseChunkBytes) {
            case .bytes(let chunk):
                let isDisc = nextParseNeedsDiscontinuity
                let status = parseStreamBytes(chunk, isDiscontinuity: isDisc)
                nextParseNeedsDiscontinuity = false
                parseByteOffset += Int64(chunk.count)
                if status != noErr {
                    // If we hit a parse error at/near EOF (e.g. trailing non-audio metadata), finish cleanly.
                    if byteSource.isAtSequentialEOF, let total = byteSource.totalLength, parseByteOffset >= total {
                        return .eof
                    }
                    return .fallback(.decoderFailure)
                }
                if let streamID = fileStreamID {
                    refreshStreamMetadata(from: streamID)
                    refreshDurationEstimate(notifyIfChanged: true)
                }
            case .waiting:
                return .waiting
            case .eof:
                return .eof
            case .fallback(let reason):
                return .fallback(reason)
            case .failure(let error):
                return .failure(error)
            }
        }
        return packetReadIndex < packetQueue.count ? .producedPackets : .waiting
    }

    // MARK: - Mode B (Non-optimized M4A via `AudioFileOpenWithCallbacks` + `ExtAudioFileWrapAudioFileID`)

    private func transitionToNonOptimizedM4A() -> PCMSourceOpenResult {
        closeAudioFileStreamOnly()
        closeAudioConverter()

        guard byteSource.canRangeSeek, let total = byteSource.totalLength, total > 0 else {
            close()
            return .fallback(.nonOptimizedContainer)
        }

        callbackReadError = nil
        callbackFallbackReason = nil

        let hint = Self.fileTypeHint(contentType: byteSource.contentType, url: byteSource.finalURL)
        var audioFileID: AudioFileID?
        var openStatus = AudioFileOpenWithCallbacks(
            Unmanaged.passUnretained(self).toOpaque(),
            Self.audioFileReadProc,
            nil,
            Self.audioFileGetSizeProc,
            nil,
            hint,
            &audioFileID
        )
        if (openStatus != noErr || audioFileID == nil) && hint != 0 && !isClosed && callbackReadError == nil && callbackFallbackReason == nil {
            openStatus = AudioFileOpenWithCallbacks(
                Unmanaged.passUnretained(self).toOpaque(),
                Self.audioFileReadProc,
                nil,
                Self.audioFileGetSizeProc,
                nil,
                0,
                &audioFileID
            )
        }

        guard openStatus == noErr, let audioFileID else {
            return resolveCallbackOpenFailure()
        }
        callbackAudioFileID = audioFileID

        var extRef: ExtAudioFileRef?
        let wrapStatus = ExtAudioFileWrapAudioFileID(audioFileID, false, &extRef)
        guard wrapStatus == noErr, let extRef else {
            return resolveCallbackOpenFailure()
        }
        callbackExtAudioFile = extRef

        var fileASBD = AudioStreamBasicDescription()
        var fileASBDSize = UInt32(MemoryLayout<AudioStreamBasicDescription>.size)
        let fmtStatus = ExtAudioFileGetProperty(
            extRef,
            kExtAudioFileProperty_FileDataFormat,
            &fileASBDSize,
            &fileASBD
        )
        guard fmtStatus == noErr else {
            return resolveCallbackOpenFailure()
        }

        let pcmFormat = PCMFormat(sampleRate: fileASBD.mSampleRate, channelCount: fileASBD.mChannelsPerFrame)
        guard pcmFormat.isValid else {
            close()
            return .fallback(.nonOptimizedContainer)
        }

        var clientASBD = pcmFormat.float32NonInterleavedASBD
        let clientSize = UInt32(MemoryLayout<AudioStreamBasicDescription>.size)
        let setStatus = ExtAudioFileSetProperty(
            extRef,
            kExtAudioFileProperty_ClientDataFormat,
            clientSize,
            &clientASBD
        )
        guard setStatus == noErr else {
            return resolveCallbackOpenFailure()
        }

        var lengthFrames: Int64 = 0
        var lengthSize = UInt32(MemoryLayout<Int64>.size)
        let lengthStatus = ExtAudioFileGetProperty(
            extRef,
            kExtAudioFileProperty_FileLengthFrames,
            &lengthSize,
            &lengthFrames
        )
        if lengthStatus == noErr, lengthFrames > 0 {
            callbackTotalFrames = lengthFrames
            duration = Double(lengthFrames) / pcmFormat.sampleRate
        } else {
            callbackTotalFrames = 0
            duration = nil
        }

        format = pcmFormat
        mode = .callbackExtAudioFile
        isReady = true
        currentMediaFrame = 0
        isAtEOF = false

        if requestedStartSeconds > 0 {
            switch seekCallbackExtAudioFile(to: requestedStartSeconds, format: pcmFormat) {
            case .ready(let actual):
                return .ready(format: pcmFormat, duration: duration, actualStartSeconds: actual)
            case .pending(let target):
                return .ready(format: pcmFormat, duration: duration, actualStartSeconds: target)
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

    private func resolveCallbackOpenFailure() -> PCMSourceOpenResult {
        let readErr = callbackReadError ?? byteSource.terminalError
        let fbReason = callbackFallbackReason ?? byteSource.fallbackReason
        let wasClosed = isClosed
        close()
        if wasClosed {
            return .failure(URLError(.cancelled))
        }
        if let readErr, Failure(readErr).isNetwork {
            return .failure(readErr)
        }
        return .fallback(fbReason ?? .nonOptimizedContainer)
    }

    private func seekCallbackExtAudioFile(to seconds: Double, format: PCMFormat) -> PCMSourceSeekResult {
        guard let extRef = callbackExtAudioFile else {
            return .failure(Self.osStatusError(kAudioFileNotOpenError))
        }
        callbackReadError = nil
        callbackFallbackReason = nil

        var targetFrame = Int64((seconds * format.sampleRate).rounded())
        if callbackTotalFrames > 0, targetFrame >= callbackTotalFrames {
            currentMediaFrame = callbackTotalFrames
            isAtEOF = true
            return .ready(actualSeconds: Double(callbackTotalFrames) / format.sampleRate)
        }
        targetFrame = max(targetFrame, 0)

        let seekStatus = ExtAudioFileSeek(extRef, targetFrame)
        guard seekStatus == noErr else {
            if let reason = callbackFallbackReason ?? byteSource.fallbackReason {
                return .fallback(reason)
            }
            if let err = callbackReadError ?? byteSource.terminalError {
                return .failure(err)
            }
            return .failure(Self.osStatusError(seekStatus))
        }

        var toldFrame: Int64 = targetFrame
        if ExtAudioFileTell(extRef, &toldFrame) == noErr, toldFrame >= 0 {
            currentMediaFrame = toldFrame
        } else {
            currentMediaFrame = targetFrame
        }
        isAtEOF = false
        return .ready(actualSeconds: Double(currentMediaFrame) / format.sampleRate)
    }

    private func readFromCallbackExtAudioFile(maxFrames: Int, format: PCMFormat) -> PCMSourceReadResult {
        guard let extRef = callbackExtAudioFile else {
            return .failure(Self.osStatusError(kAudioFileNotOpenError))
        }
        let channels = Int(format.channelCount)
        ensureScratchCapacity(frames: maxFrames, channels: channels)
        guard let scratchStorage, let readBufferList else {
            return .failure(Self.osStatusError(kAudio_ParamError))
        }

        callbackReadError = nil
        callbackFallbackReason = nil

        let byteCount = UInt32(maxFrames * MemoryLayout<Float>.size)
        for ch in 0..<channels {
            readBufferList[ch] = AudioBuffer(
                mNumberChannels: 1,
                mDataByteSize: byteCount,
                mData: UnsafeMutableRawPointer(scratchStorage.advanced(by: ch * scratchCapacityFrames))
            )
        }

        var ioFrames = UInt32(maxFrames)
        let readStatus = ExtAudioFileRead(extRef, &ioFrames, readBufferList.unsafeMutablePointer)
        if readStatus != noErr {
            if let reason = callbackFallbackReason ?? byteSource.fallbackReason {
                return .fallback(reason)
            }
            if let err = callbackReadError ?? byteSource.terminalError {
                return .failure(err)
            }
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

    private func closeCallbackExtAudioFile() {
        // Core Audio requires disposing `ExtAudioFile` BEFORE closing the wrapped `AudioFileID`.
        if let extRef = callbackExtAudioFile {
            _ = ExtAudioFileDispose(extRef)
            callbackExtAudioFile = nil
        }
        if let fileID = callbackAudioFileID {
            _ = AudioFileClose(fileID)
            callbackAudioFileID = nil
        }
        callbackTotalFrames = 0
    }

    // MARK: - Core Audio C Callbacks

    private static let propertyListenerProc: AudioFileStream_PropertyListenerProc = { clientData, streamID, propertyID, _ in
        let source = Unmanaged<StreamingPCMSource>.fromOpaque(clientData).takeUnretainedValue()
        source.handleStreamProperty(streamID: streamID, propertyID: propertyID)
    }

    private static let packetsProc: AudioFileStream_PacketsProc = { clientData, numberBytes, numberPackets, inputData, packetDescriptions in
        let source = Unmanaged<StreamingPCMSource>.fromOpaque(clientData).takeUnretainedValue()
        source.handleStreamPackets(
            numberBytes: numberBytes,
            numberPackets: numberPackets,
            inputData: inputData,
            packetDescriptions: packetDescriptions
        )
    }

    private static let converterInputProc: AudioConverterComplexInputDataProc = { _, ioNumberDataPackets, ioData, outDataPacketDescription, userData in
        guard let userData else {
            ioNumberDataPackets.pointee = 0
            return kAudio_ParamError
        }
        let source = Unmanaged<StreamingPCMSource>.fromOpaque(userData).takeUnretainedValue()
        return source.provideConverterPacket(
            ioNumberDataPackets: ioNumberDataPackets,
            ioData: ioData,
            outDataPacketDescription: outDataPacketDescription
        )
    }

    private static let audioFileReadProc: AudioFile_ReadProc = { clientData, inPosition, requestCount, buffer, actualCount in
        let source = Unmanaged<StreamingPCMSource>.fromOpaque(clientData).takeUnretainedValue()
        return source.handleCallbackRead(
            position: inPosition,
            requestCount: requestCount,
            buffer: buffer,
            actualCount: actualCount
        )
    }

    private static let audioFileGetSizeProc: AudioFile_GetSizeProc = { clientData in
        let source = Unmanaged<StreamingPCMSource>.fromOpaque(clientData).takeUnretainedValue()
        return source.byteSource.totalLength ?? 0
    }

    private func handleStreamProperty(streamID: AudioFileStreamID, propertyID: AudioFileStreamPropertyID) {
        switch propertyID {
        case kAudioFileStreamProperty_DataFormat:
            var asbd = AudioStreamBasicDescription()
            var size = UInt32(MemoryLayout<AudioStreamBasicDescription>.size)
            if AudioFileStreamGetProperty(streamID, propertyID, &size, &asbd) == noErr {
                inputASBD = asbd
            }

        case kAudioFileStreamProperty_MagicCookieData:
            readMagicCookie(from: streamID)

        case kAudioFileStreamProperty_DataOffset:
            var offset: Int64 = 0
            var size = UInt32(MemoryLayout<Int64>.size)
            if AudioFileStreamGetProperty(streamID, propertyID, &size, &offset) == noErr {
                dataOffset = max(offset, 0)
            }

        case kAudioFileStreamProperty_AudioDataByteCount:
            var count: UInt64 = 0
            var size = UInt32(MemoryLayout<UInt64>.size)
            if AudioFileStreamGetProperty(streamID, propertyID, &size, &count) == noErr {
                audioDataByteCount = count
            }

        case kAudioFileStreamProperty_AudioDataPacketCount:
            var count: UInt64 = 0
            var size = UInt32(MemoryLayout<UInt64>.size)
            if AudioFileStreamGetProperty(streamID, propertyID, &size, &count) == noErr {
                audioDataPacketCount = count
            }

        case kAudioFileStreamProperty_BitRate:
            var rate: UInt32 = 0
            var size = UInt32(MemoryLayout<UInt32>.size)
            if AudioFileStreamGetProperty(streamID, propertyID, &size, &rate) == noErr, rate > 0 {
                bitRate = rate
            }

        case kAudioFileStreamProperty_ReadyToProducePackets:
            refreshStreamMetadata(from: streamID)
            streamReadyToProducePackets = true

        default:
            break
        }
    }

    private func handleStreamPackets(
        numberBytes: UInt32,
        numberPackets: UInt32,
        inputData: UnsafeRawPointer,
        packetDescriptions: UnsafeMutablePointer<AudioStreamPacketDescription>?
    ) {
        guard numberBytes > 0, numberPackets > 0 else { return }

        if let packetDescriptions {
            for i in 0..<Int(numberPackets) {
                let desc = packetDescriptions[i]
                let start = Int(desc.mStartOffset)
                let size = Int(desc.mDataByteSize)
                guard start >= 0, size > 0, start + size <= Int(numberBytes) else { continue }
                let packetData = Data(bytes: inputData.advanced(by: start), count: size)
                let frames = desc.mVariableFramesInPacket > 0 ? desc.mVariableFramesInPacket : inputASBD.mFramesPerPacket
                packetQueue.append(QueuedPacket(data: packetData, framesPerPacket: frames))
            }
        } else {
            let bytesPerPacket = inputASBD.mBytesPerPacket > 0
                ? Int(inputASBD.mBytesPerPacket)
                : Int(numberBytes) / max(Int(numberPackets), 1)
            guard bytesPerPacket > 0 else { return }
            let count = Int(numberPackets)
            for i in 0..<count {
                let start = i * bytesPerPacket
                let size = min(bytesPerPacket, Int(numberBytes) - start)
                guard size > 0 else { break }
                let packetData = Data(bytes: inputData.advanced(by: start), count: size)
                packetQueue.append(QueuedPacket(data: packetData, framesPerPacket: inputASBD.mFramesPerPacket))
            }
        }
    }

    private func provideConverterPacket(
        ioNumberDataPackets: UnsafeMutablePointer<UInt32>,
        ioData: UnsafeMutablePointer<AudioBufferList>,
        outDataPacketDescription: UnsafeMutablePointer<UnsafeMutablePointer<AudioStreamPacketDescription>?>?
    ) -> OSStatus {
        guard packetReadIndex < packetQueue.count else {
            ioNumberDataPackets.pointee = 0
            ioData.pointee.mNumberBuffers = 1
            ioData.pointee.mBuffers.mDataByteSize = 0
            ioData.pointee.mBuffers.mData = nil
            return isStreamAtEOF ? noErr : Self.needMoreDataStatus
        }

        let packet = packetQueue[packetReadIndex]
        packetReadIndex += 1
        if packetReadIndex > 64 && packetReadIndex * 2 >= packetQueue.count {
            packetQueue.removeFirst(packetReadIndex)
            packetReadIndex = 0
        }

        let byteCount = packet.data.count
        ensureConverterInputCapacity(byteCount)
        guard let inputBuffer = converterInputBuffer, let descPtr = converterPacketDescPtr else {
            ioNumberDataPackets.pointee = 0
            return kAudio_ParamError
        }

        packet.data.withUnsafeBytes { raw in
            if let base = raw.baseAddress, byteCount > 0 {
                memcpy(inputBuffer, base, byteCount)
            }
        }

        ioData.pointee.mNumberBuffers = 1
        ioData.pointee.mBuffers.mNumberChannels = inputASBD.mChannelsPerFrame
        ioData.pointee.mBuffers.mDataByteSize = UInt32(byteCount)
        ioData.pointee.mBuffers.mData = inputBuffer
        ioNumberDataPackets.pointee = 1

        if let outDesc = outDataPacketDescription {
            descPtr.pointee = AudioStreamPacketDescription(
                mStartOffset: 0,
                mVariableFramesInPacket: 0,
                mDataByteSize: UInt32(byteCount)
            )
            outDesc.pointee = descPtr
        }
        return noErr
    }

    private func handleCallbackRead(
        position: Int64,
        requestCount: UInt32,
        buffer: UnsafeMutableRawPointer,
        actualCount: UnsafeMutablePointer<UInt32>
    ) -> OSStatus {
        guard requestCount > 0 else {
            actualCount.pointee = 0
            return noErr
        }

        switch byteSource.readBlocking(at: position, count: Int(requestCount), timeout: callbackReadTimeout) {
        case .bytes(let data):
            data.withUnsafeBytes { raw in
                if let base = raw.baseAddress, !data.isEmpty {
                    memcpy(buffer, base, data.count)
                }
            }
            actualCount.pointee = UInt32(data.count)
            return noErr

        case .eof:
            actualCount.pointee = 0
            return kAudioFileEndOfFileError

        case .cancelled:
            actualCount.pointee = 0
            callbackReadError = URLError(.cancelled)
            return kAudioFileNotOpenError

        case .fallback(let reason):
            actualCount.pointee = 0
            callbackFallbackReason = reason
            return kAudioFileOperationNotSupportedError

        case .failure(let error):
            actualCount.pointee = 0
            callbackReadError = error
            return kAudioFileOperationNotSupportedError
        }
    }

    // MARK: - Metadata & Helpers

    private func refreshStreamMetadata(from streamID: AudioFileStreamID) {
        if inputASBD.mSampleRate == 0 {
            var asbd = AudioStreamBasicDescription()
            var size = UInt32(MemoryLayout<AudioStreamBasicDescription>.size)
            if AudioFileStreamGetProperty(streamID, kAudioFileStreamProperty_DataFormat, &size, &asbd) == noErr {
                inputASBD = asbd
            }
        }
        if magicCookie.isEmpty {
            readMagicCookie(from: streamID)
        }
        if dataOffset == 0 {
            var offset: Int64 = 0
            var size = UInt32(MemoryLayout<Int64>.size)
            if AudioFileStreamGetProperty(streamID, kAudioFileStreamProperty_DataOffset, &size, &offset) == noErr {
                dataOffset = max(offset, 0)
            }
        }
        if audioDataByteCount == 0 {
            var count: UInt64 = 0
            var size = UInt32(MemoryLayout<UInt64>.size)
            if AudioFileStreamGetProperty(streamID, kAudioFileStreamProperty_AudioDataByteCount, &size, &count) == noErr {
                audioDataByteCount = count
            }
        }
        if audioDataPacketCount == 0 {
            var count: UInt64 = 0
            var size = UInt32(MemoryLayout<UInt64>.size)
            if AudioFileStreamGetProperty(streamID, kAudioFileStreamProperty_AudioDataPacketCount, &size, &count) == noErr {
                audioDataPacketCount = count
            }
        }
        var rate: UInt32 = 0
        var rateSize = UInt32(MemoryLayout<UInt32>.size)
        if AudioFileStreamGetProperty(streamID, kAudioFileStreamProperty_BitRate, &rateSize, &rate) == noErr, rate > 0 {
            bitRate = rate
        }
    }

    private func readMagicCookie(from streamID: AudioFileStreamID) {
        var size: UInt32 = 0
        var writable: DarwinBoolean = false
        let infoStatus = AudioFileStreamGetPropertyInfo(
            streamID,
            kAudioFileStreamProperty_MagicCookieData,
            &size,
            &writable
        )
        guard infoStatus == noErr, size > 0 else { return }
        var data = Data(count: Int(size))
        let getStatus = data.withUnsafeMutableBytes { raw -> OSStatus in
            guard let base = raw.baseAddress else { return kAudio_ParamError }
            return AudioFileStreamGetProperty(streamID, kAudioFileStreamProperty_MagicCookieData, &size, base)
        }
        if getStatus == noErr {
            magicCookie = data.prefix(Int(size))
        }
    }

    private func refreshDurationEstimate(notifyIfChanged: Bool) {
        var computed: Double?
        if audioDataPacketCount > 0, inputASBD.mFramesPerPacket > 0, inputASBD.mSampleRate > 0 {
            computed = Double(audioDataPacketCount) * Double(inputASBD.mFramesPerPacket) / inputASBD.mSampleRate
        } else if bitRate > 0 {
            let audioBytes: Double?
            if audioDataByteCount > 0 {
                audioBytes = Double(audioDataByteCount)
            } else if let total = byteSource.totalLength, total > dataOffset {
                audioBytes = Double(total - dataOffset)
            } else {
                audioBytes = nil
            }
            if let audioBytes, audioBytes > 0 {
                computed = (audioBytes * 8.0) / Double(bitRate)
            }
        }

        guard let computed, computed.isFinite, computed > 0 else { return }
        let previous = duration
        duration = computed
        if notifyIfChanged, (previous == nil || abs(computed - (previous ?? 0)) > 0.25) {
            onDurationUpdated?(computed)
        }
    }

    private func queuedPacketFrames() -> UInt64 {
        guard packetReadIndex < packetQueue.count else { return 0 }
        var total: UInt64 = 0
        for i in packetReadIndex..<packetQueue.count {
            total += UInt64(packetQueue[i].framesPerPacket)
        }
        return total
    }

    private func ensureConverterInputCapacity(_ requiredBytes: Int) {
        let needed = max(requiredBytes, 1)
        if converterInputBuffer != nil, converterInputCapacity >= needed {
            return
        }
        if let existing = converterInputBuffer {
            existing.deallocate()
        }
        let capacity = max(needed, 4096)
        converterInputBuffer = UnsafeMutableRawPointer.allocate(
            byteCount: capacity,
            alignment: MemoryLayout<UInt8>.alignment
        )
        converterInputCapacity = capacity
    }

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

    private static func fileTypeHint(contentType: String?, url: URL) -> AudioFileTypeID {
        if let mime = contentType?.lowercased() {
            switch mime {
            case "audio/mpeg", "audio/mp3":
                return kAudioFileMP3Type
            case "audio/mp4", "audio/x-m4a", "audio/m4a", "video/mp4":
                return kAudioFileM4AType
            case "audio/aac", "audio/aacp", "audio/x-aac":
                return kAudioFileAAC_ADTSType
            default:
                break
            }
        }
        switch url.pathExtension.lowercased() {
        case "mp3":
            return kAudioFileMP3Type
        case "m4a", "m4b", "mp4":
            return kAudioFileM4AType
        case "aac":
            return kAudioFileAAC_ADTSType
        default:
            return 0
        }
    }

    private static func osStatusError(_ status: OSStatus) -> NSError {
        NSError(domain: NSOSStatusErrorDomain, code: Int(status))
    }
}
