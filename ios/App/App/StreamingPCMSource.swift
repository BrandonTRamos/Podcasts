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
    private static let parseChunkBytes = PreparedMP3Start.chunkBytes
    private static let needMoreDataStatus: OSStatus = -20_001
    private static let maxDecodeIterations: Int = 32

    private enum Mode {
        case opening
        case audioFileStream
        case callbackExtAudioFile
    }

    let url: URL
    let byteSource: ProgressiveHTTPByteSource
    private let manifest: PreparedManifest?
    private let mp3Index: PreparedMP3Index?
    private let startBudget = PreparedMP3Start()
    private var packetQueue = StreamPacketQueue()
    private var gapless: PreparedMP3Frames?
    private(set) var exactPosition = true
    private var decodeFrom: Int64 = 0
    private let startupBytesThreshold: Int
    private let callbackReadTimeout: TimeInterval

    private(set) var format: PCMFormat?
    private(set) var duration: Double?
    private(set) var isReady: Bool = false
    var canPrepareAdBreak: Bool {
        // AudioFile callbacks use blocking byte reads. The packet decoder returns .waiting instead.
        exactPosition && (mode != .callbackExtAudioFile || byteSource.isAtSequentialEOF)
    }

    private let callbackLock = NSLock()
    private var _onDataAvailable: (() -> Void)?
    private var _onDurationUpdated: ((Double) -> Void)?
    private var _onNetworkError: ((Failure) -> Void)?

    var onDataAvailable: (() -> Void)? {
        get { callbackLock.withLock { _onDataAvailable } }
        set { callbackLock.withLock { _onDataAvailable = newValue } }
    }

    var onDurationUpdated: ((Double) -> Void)? {
        get { callbackLock.withLock { _onDurationUpdated } }
        set { callbackLock.withLock { _onDurationUpdated = newValue } }
    }

    var onNetworkError: ((Failure) -> Void)? {
        get { callbackLock.withLock { _onNetworkError } }
        set { callbackLock.withLock { _onNetworkError = newValue } }
    }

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
    private var didProbeMagicCookie: Bool = false
    private var dataOffset: Int64 = 0
    private var audioDataByteCount: UInt64 = 0
    private var audioDataPacketCount: UInt64 = 0
    private var bitRate: UInt32 = 0
    private(set) var parseByteOffset: Int64 = 0
    private var nextParseNeedsDiscontinuity: Bool = false
    private var isStreamAtEOF: Bool = false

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

    private let scratch = PCMScratchBuffer()

    init(
        url: URL,
        transport: any HTTPByteTransport = URLSessionHTTPByteTransport.shared,
        manifest: PreparedManifest? = nil, mp3Index: PreparedMP3Index? = nil,
        cacheDirectory: URL = StreamCacheStorage.defaultDirectory,
        startupBytesThreshold: Int = StreamingPCMSource.defaultStartupBytesThreshold,
        callbackReadTimeout: TimeInterval = 15.0
    ) {
        self.url = url
        self.manifest = manifest
        self.mp3Index = manifest.flatMap { mp3Index?.valid(for: $0) == true ? mp3Index : nil }
        self.byteSource = ProgressiveHTTPByteSource(url: url, transport: transport, cacheDirectory: cacheDirectory)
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
            let handler = self?.onDataAvailable
            handler?()
        }
        byteSource.onNetworkError = { [weak self] failure in
            let handler = self?.onNetworkError
            handler?(failure)
        }
        byteSource.start()

        return pollOpen(requestedStartSeconds: requestedStartSeconds)
    }

    func pollOpen(requestedStartSeconds: Double) -> PCMSourceOpenResult {
        guard !isClosed else {
            return .failure(URLError(.cancelled))
        }
        if isReady, let format {
            let position = max(decodeFrom, currentMediaFrame - (exactPosition ? gapless?.leading ?? 0 : 0))
            return .ready(format: format, duration: duration, actualStartSeconds: Double(position) / format.sampleRate)
        }
        if requestedStartSeconds.isFinite {
            self.requestedStartSeconds = max(requestedStartSeconds, 0)
        }

        return pollOpen(startup: byteSource.startup)
    }

    func pollOpen(startup: ProgressiveHTTPByteSource.Startup, cachedOnly: Bool = false) -> PCMSourceOpenResult {
        if let reason = startup.fallback {
            close()
            return .fallback(reason)
        }

        // Wait for the startup window (~32 KB) or EOF. Only a genuinely empty EOF is unsupported.
        if startup.prefix == 0 || (fileStreamID == nil && startup.prefix < Int64(startupBytesThreshold) && !startup.eof) {
            if let error = startup.error {
                close()
                return .failure(error)
            }
            if startup.eof {
                close()
                return .fallback(.unsupportedFormat)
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
        while !streamReadyToProducePackets || (manifest?.format == "MP3" && packetQueue.isEmpty) {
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
                close()
                return .fallback(.unsupportedFormat)

            case .fallback(let reason):
                close()
                return .fallback(reason)

            case .failure(let error):
                close()
                return .failure(error)
            }
        }

        // The first packet identifies whether the parser passed through the Xing tag.
        // Establish the clock before the preference arrives. Only the reader may cut audio.
        if inputASBD.mSampleRate == 0, let streamID = fileStreamID { refreshStreamMetadata(from: streamID) }
        let rate = inputASBD.mSampleRate
        gapless = PreparedMP3Frames(manifest: manifest, rate: rate, cache: byteSource, firstPacket: packetQueue.firstData)
        var resume: Int64?
        if let manifest, manifest.format == "MP3",
           PreparedMP3Start.supports(requestedStartSeconds, manifest: manifest),
           inputASBD.mFormatID == kAudioFormatMPEGLayer3, rate > 0, rate <= 48_000 {
            let frame = Int64((requestedStartSeconds * rate).rounded())
            let target = frame + (gapless?.leading ?? 0)
            let issue = startBudget.scan(cache: byteSource, through: target, cachedEnd: cachedOnly ? startup.prefix : nil,
                progress: { (parseByteOffset, packetQueue.queuedFrames, packetQueue.count) },
                wake: { [weak self] in self?.onDataAvailable?() }) { bytes in
                    guard parseStreamBytes(bytes, isDiscontinuity: false) == noErr else { return false }
                    parseByteOffset += Int64(bytes.count)
                    return true
                }
            if let issue {
                if case .pending = issue { return issue }
                close()
                return issue
            }
            if rate == inputASBD.mSampleRate, let start = packetQueue.startFrame(for: target, sampleRate: rate) {
                currentMediaFrame = start
                resume = frame
            }
        }
        startBudget.reset()
        guard let outputFormat = buildOutputFormatAndConverter(), resume == nil || rate == outputFormat.sampleRate else {
            close()
            return .fallback(.decoderFailure)
        }

        format = outputFormat
        refreshDurationEstimate(notifyIfChanged: false)
        mode = .audioFileStream
        isReady = true
        isAtEOF = false
        if let resume {
            decodeFrom = resume
            return .ready(format: outputFormat, duration: duration, actualStartSeconds: Double(resume) / rate)
        }
        currentMediaFrame = 0
        if self.requestedStartSeconds > 0 {
            switch seekAudioFileStream(to: requestedStartSeconds, format: outputFormat, restart: false) {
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
            func pull() -> PCMSourceReadResult { readFromAudioFileStream(maxFrames: max(maxFrames, 1), format: format) }
            if let gapless { return gapless.read(exact: exactPosition, from: decodeFrom, pull) }
            return decodeFrom == 0 ? pull() : PCMChunk.read(from: decodeFrom, pull)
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
            let queuedSec = format.map { Double(packetQueue.queuedFrames) / $0.sampleRate } ?? 0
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
        callbackLock.withLock {
            _onDataAvailable = nil
            _onNetworkError = nil
        }
        byteSource.cancelAll()
    }

    func cancelPendingSeekIO() {
        byteSource.cancelPendingRange()
    }

    func close() {
        isClosed = true
        startBudget.reset()
        callbackLock.withLock {
            _onDataAvailable = nil
            _onDurationUpdated = nil
            _onNetworkError = nil
        }
        byteSource.close()
        closeAudioFileStreamOnly()
        closeAudioConverter()
        closeCallbackExtAudioFile()
        scratch.release()
        format = nil
        duration = nil
        gapless = nil
        exactPosition = true
        decodeFrom = 0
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
        didProbeMagicCookie = false
        dataOffset = 0
        audioDataByteCount = 0
        audioDataPacketCount = 0
        bitRate = 0
        packetQueue.clear()
        return true
    }

    private func closeAudioFileStreamOnly() {
        if let streamID = fileStreamID {
            _ = AudioFileStreamClose(streamID)
            fileStreamID = nil
        }
        streamReadyToProducePackets = false
        packetQueue.clear(keepingCapacity: false)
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

    private func seekAudioFileStream(to targetSeconds: Double, format: PCMFormat, restart: Bool = true) -> PCMSourceSeekResult {
        guard let streamID = fileStreamID, let converter = audioConverter else {
            return .failure(Self.osStatusError(kAudioFileNotOpenError))
        }

        if let duration, duration > 0, targetSeconds >= duration {
            isAtEOF = true
            isStreamAtEOF = true
            packetQueue.clear()
            currentMediaFrame = Int64((duration * format.sampleRate).rounded())
            return .ready(actualSeconds: duration)
        }

        let framesPerPacket = Int64(max(inputASBD.mFramesPerPacket, 1))
        let leading = gapless?.leading ?? 0
        let targetFrame = targetSeconds > 0 ? Int64((targetSeconds * format.sampleRate).rounded()) + leading : 0
        // Preserve the decoder reservoir for nearby positions already in
        // the packet queue. Never decode a long prefix or fetch it for a seek.
        let ahead = targetFrame - currentMediaFrame
        if targetSeconds > 0, gapless != nil, exactPosition, !isAtEOF, ahead >= 0,
           Double(ahead) <= 2 * format.sampleRate, UInt64(ahead) < packetQueue.queuedFrames {
            decodeFrom = max(0, targetFrame - leading)
            return .ready(actualSeconds: Double(decodeFrom) / format.sampleRate)
        }
        if restart, let manifest, manifest.format == "MP3",
           targetSeconds == 0 || PreparedMP3Start.supports(targetSeconds, manifest: manifest) {
            // The previous pump could start another range after the main actor cancelled.
            byteSource.cancelPendingRange()
            closeAudioFileStreamOnly()
            mode = .opening
            didRetryWithoutHint = false
            isReady = false
            exactPosition = true
            isStreamAtEOF = false
            nextParseNeedsDiscontinuity = false
            parseByteOffset = 0
            decodeFrom = 0
            requestedStartSeconds = targetSeconds
            switch pollOpen(startup: byteSource.startup, cachedOnly: true) {
            case .ready(let reopened, _, let actual) where reopened == format: return .ready(actualSeconds: actual)
            case .failure(let error): return .failure(error)
            case .fallback(let reason): return .fallback(reason)
            default: return .fallback(.decoderFailure)
            }
        }
        if framesPerPacket == 1152, inputASBD.mFormatID == kAudioFormatMPEGLayer3,
           let anchor = mp3Index?.anchor(target: targetFrame, rate: format.sampleRate, tagFrames: gapless?.tagFrames) {
            return resetPackets(converter, offset: anchor.offset, frame: anchor.frame, exact: true,
                                actual: Double(targetFrame - leading) / format.sampleRate, trim: targetFrame - leading)
        }
        let targetPacket = targetFrame / framesPerPacket
        var outByteOffset: Int64 = 0
        var seekFlags = AudioFileStreamSeekFlags(rawValue: 0)
        let seekStatus = AudioFileStreamSeek(streamID, targetPacket, &outByteOffset, &seekFlags)
        let packetStart = targetPacket * framesPerPacket
        let mediaStart = max(0, packetStart - leading)
        let actualStartSeconds = Double(mediaStart) / format.sampleRate
        let packetSeconds = manifest == nil ? targetSeconds : Double(packetStart) / format.sampleRate
        guard let seek = StreamPacketSeek(reported: seekStatus == noErr ? outByteOffset : nil,
            estimated: !seekFlags.isEmpty, packetSeconds: packetSeconds, bitRate: bitRate,
            dataOffset: dataOffset, total: byteSource.totalLength, duration: duration) else {
            return .fallback(.unsupportedRangeSeek)
        }
        if let total = byteSource.totalLength, seek.offset >= total {
            guard manifest == nil || seek.exact else { return .fallback(.unsupportedRangeSeek) }
            let endSec = duration ?? actualStartSeconds
            isAtEOF = true
            isStreamAtEOF = true
            packetQueue.clear()
            currentMediaFrame = Int64((endSec * format.sampleRate).rounded())
            return .ready(actualSeconds: endSec)
        }

        return resetPackets(converter, offset: max(seek.offset, dataOffset), frame: seek.exact ? packetStart : mediaStart,
                            exact: manifest == nil || seek.exact, actual: actualStartSeconds, trim: 0)
    }

    private func resetPackets(_ converter: AudioConverterRef, offset: Int64, frame: Int64, exact: Bool,
                              actual: Double, trim: Int64) -> PCMSourceSeekResult {
        // Reset packet queue & AudioConverter, and flag next parse as discontinuity.
        packetQueue.clear()
        _ = AudioConverterReset(converter)
        exactPosition = exact
        decodeFrom = trim
        parseByteOffset = offset
        nextParseNeedsDiscontinuity = true
        isStreamAtEOF = false
        isAtEOF = false
        currentMediaFrame = frame

        switch byteSource.prepareForRead(at: parseByteOffset) {
        case .cached: return .ready(actualSeconds: actual)
        case .rangeRequested, .waitingForSequential: return .pending(targetSeconds: actual)
        case .eof:
            isAtEOF = true
            isStreamAtEOF = true
            return .ready(actualSeconds: actual)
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
        scratch.ensureCapacity(frames: maxFrames, channels: channels)

        var iteration = 0
        while iteration < Self.maxDecodeIterations {
            iteration += 1

            // Ensure packets are queued (or EOF reached) before pulling from AudioConverter.
            if packetQueue.isEmpty && !isStreamAtEOF {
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

            guard let bufferList = scratch.prepareBufferList(frames: maxFrames, channels: channels) else {
                return .failure(Self.osStatusError(kAudio_ParamError))
            }

            var ioFrames = UInt32(maxFrames)
            let status = AudioConverterFillComplexBuffer(
                converter,
                Self.converterInputProc,
                Unmanaged.passUnretained(self).toOpaque(),
                &ioFrames,
                bufferList,
                nil
            )

            if ioFrames > 0 {
                let framesRead = Int(ioFrames)
                let startFrame = currentMediaFrame
                let channelArrays = scratch.copyChannels(frameCount: framesRead, channelCount: channels)
                currentMediaFrame += Int64(framesRead)
                return .frames(PCMChunk(channels: channelArrays, mediaStartFrame: startFrame, format: format))
            }

            if status == Self.needMoreDataStatus || status == noErr {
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
        while packetQueue.isEmpty && reads < Self.maxDecodeIterations {
            reads += 1
            switch byteSource.readCached(at: parseByteOffset, maxLength: Self.parseChunkBytes) {
            case .bytes(let chunk):
                let isDisc = nextParseNeedsDiscontinuity
                let status = parseStreamBytes(chunk, isDiscontinuity: isDisc)
                nextParseNeedsDiscontinuity = false
                parseByteOffset += Int64(chunk.count)
                if status != noErr {
                    // If we hit a parse error at/near EOF (e.g. trailing ID3v1/non-audio metadata), finish cleanly.
                    if byteSource.isAtEndOfStream(offset: parseByteOffset) {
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
        return !packetQueue.isEmpty ? .producedPackets : .waiting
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
        guard let bufferList = scratch.prepareBufferList(frames: maxFrames, channels: channels) else {
            return .failure(Self.osStatusError(kAudio_ParamError))
        }

        callbackReadError = nil
        callbackFallbackReason = nil

        var ioFrames = UInt32(maxFrames)
        let readStatus = ExtAudioFileRead(extRef, &ioFrames, bufferList)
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
        let channelArrays = scratch.copyChannels(frameCount: framesRead, channelCount: channels)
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
        source.packetQueue.append(
            inputASBD: source.inputASBD,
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

    private func provideConverterPacket(
        ioNumberDataPackets: UnsafeMutablePointer<UInt32>,
        ioData: UnsafeMutablePointer<AudioBufferList>,
        outDataPacketDescription: UnsafeMutablePointer<UnsafeMutablePointer<AudioStreamPacketDescription>?>?
    ) -> OSStatus {
        guard let packet = packetQueue.popFirst() else {
            ioNumberDataPackets.pointee = 0
            ioData.pointee.mNumberBuffers = 1
            ioData.pointee.mBuffers.mDataByteSize = 0
            ioData.pointee.mBuffers.mData = nil
            return isStreamAtEOF ? noErr : Self.needMoreDataStatus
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
        if callbackReadError != nil || callbackFallbackReason != nil {
            actualCount.pointee = 0
            return kAudioFileOperationNotSupportedError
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
        // Reuse the same property readers as the parser callbacks. Bit rate
        // can change while parsing. Only retry other fields that are missing.
        func read(_ property: AudioFileStreamPropertyID) {
            handleStreamProperty(streamID: streamID, propertyID: property)
        }
        if inputASBD.mSampleRate == 0 { read(kAudioFileStreamProperty_DataFormat) }
        if magicCookie.isEmpty && !(didProbeMagicCookie && streamReadyToProducePackets) {
            read(kAudioFileStreamProperty_MagicCookieData)
        }
        if dataOffset == 0 { read(kAudioFileStreamProperty_DataOffset) }
        if audioDataByteCount == 0 { read(kAudioFileStreamProperty_AudioDataByteCount) }
        if audioDataPacketCount == 0 { read(kAudioFileStreamProperty_AudioDataPacketCount) }
        read(kAudioFileStreamProperty_BitRate)
    }

    private func readMagicCookie(from streamID: AudioFileStreamID) {
        if streamReadyToProducePackets { didProbeMagicCookie = true }
        var size: UInt32 = 0
        var writable: DarwinBoolean = false
        let infoStatus = AudioFileStreamGetPropertyInfo(streamID, kAudioFileStreamProperty_MagicCookieData, &size, &writable)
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
        if let gapless, let format {
            computed = Double(gapless.count) / format.sampleRate
        } else if audioDataPacketCount > 0, inputASBD.mFramesPerPacket > 0, inputASBD.mSampleRate > 0 {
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
            let handler = onDurationUpdated
            handler?(computed)
        }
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

    private static func fileTypeHint(contentType: String?, url: URL) -> AudioFileTypeID {
        if let mime = contentType?.lowercased() {
            switch mime {
            case "audio/mpeg", "audio/mp3": return kAudioFileMP3Type
            case "audio/mp4", "audio/x-m4a", "audio/m4a", "video/mp4": return kAudioFileM4AType
            case "audio/aac", "audio/aacp", "audio/x-aac": return kAudioFileAAC_ADTSType
            default: break
            }
        }
        switch url.pathExtension.lowercased() {
        case "mp3": return kAudioFileMP3Type
        case "m4a", "m4b", "mp4": return kAudioFileM4AType
        case "aac": return kAudioFileAAC_ADTSType
        default: return 0
        }
    }

    private static func osStatusError(_ status: OSStatus) -> NSError {
        NSError(domain: NSOSStatusErrorDomain, code: Int(status))
    }
}
