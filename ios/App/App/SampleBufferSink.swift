import AVFoundation
import CoreAudioTypes
import CoreMedia
import Foundation

/// Lifecycle status of a `SampleBufferSink`'s underlying audio renderer.
enum SampleBufferSinkStatus: Equatable, Sendable {
    case unknown
    case rendering
    case failed
}

/// Thin testable boundary wrapping `AVSampleBufferAudioRenderer` + `AVSampleBufferRenderSynchronizer`.
///
/// Compiles on both macOS (`AppTests`) and iOS (`App`) with zero `UIKit`, `Capacitor`, or `AVAudioSession` imports.
/// Production uses `AVSampleBufferSink`; macOS unit tests inject a deterministic fake sink to capture emitted
/// `CMSampleBuffer`s, rate/seek/flush calls, format transitions, automatic flushes, and exact EOF boundaries.
protocol SampleBufferSink: AnyObject {
    /// Current presentation time on the synchronizer's clock (thread-safe to read from main or decode queue).
    var currentTime: CMTime { get }
    /// Current playback rate on the synchronizer (thread-safe to read from main or decode queue).
    var rate: Float { get }
    var isReadyForMoreMediaData: Bool { get }
    var status: SampleBufferSinkStatus { get }
    var error: Error? { get }

    /// Invoked when the system automatically flushes enqueued buffers (e.g. route or rate change), carrying
    /// the flush timestamp from `AVSampleBufferAudioRendererFlushTimeKey`.
    var onAutomaticFlush: (@Sendable (CMTime) -> Void)? { get set }
    /// Invoked when the underlying audio renderer transitions to `.failed`.
    var onFailure: (@Sendable (Error?) -> Void)? { get set }

    /// Ensures the audio renderer is configured with `.timeDomain` for `format`, recreating the renderer cleanly
    /// if the sample rate or channel count changed from the previously rendered episode.
    func prepare(for format: PCMFormat)
    func enqueue(_ sampleBuffer: CMSampleBuffer)
    func requestMediaDataWhenReady(on queue: DispatchQueue, using block: @escaping @Sendable () -> Void)
    func stopRequestingMediaData()
    func flush()
    /// Sets playback rate and optional render time atomically (pass `.invalid` to preserve current time).
    func setRate(_ rate: Float, time: CMTime)

    func addPeriodicTimeObserver(
        forInterval interval: CMTime,
        queue: DispatchQueue,
        using block: @escaping @Sendable (CMTime) -> Void
    ) -> Any

    func addBoundaryTimeObserver(
        forTime time: CMTime,
        queue: DispatchQueue,
        using block: @escaping @Sendable () -> Void
    ) -> Any

    func removeTimeObserver(_ token: Any)

    /// Rebuilds the synchronizer and audio renderer cleanly (e.g. after iOS media services reset).
    func rebuild()
}

/// The decode queue owns the processor and its scratch space. Ordinary Smart
/// Speed needs neither the three Audio Units nor a second copy of its samples.
final class SampleBufferVoiceBoost {
    private let processor = VoiceBoostProcessor()
    private let scratch = PCMScratchBuffer()

    init(format: PCMFormat, maxFrames: Int) throws {
        try processor.prepare(sampleRate: format.sampleRate, channelCount: format.channelCount, maxFrames: UInt32(maxFrames))
    }

    func reset() { processor.reset() }

    func process(_ block: TrimmedPCMBlock) throws -> UnsafePointer<AudioBufferList> {
        guard let buffers = scratch.load(channels: block.channels, frameCount: block.frameCount) else {
            throw PCMSampleBufferBuilder.BuildError.invalidInput
        }
        processor.process(bufferList: buffers, frameCount: UInt32(block.frameCount), enabled: true)
        return UnsafePointer(buffers)
    }
}

/// Builds and inspects interleaved 32-bit float PCM `CMSampleBuffer`s for `AVSampleBufferAudioRenderer`.
enum PCMSampleBufferBuilder {
    enum BuildError: Error, Equatable {
        case invalidInput
        case coreMediaFailure(OSStatus)
    }

    static func makeFormatDescription(for format: PCMFormat) throws -> CMAudioFormatDescription {
        guard format.isValid else { throw BuildError.invalidInput }
        var asbd = format.float32InterleavedASBD
        var description: CMAudioFormatDescription?
        let status: OSStatus
        if format.channelCount == 1 || format.channelCount == 2 {
            var layout = AudioChannelLayout()
            layout.mChannelLayoutTag = format.channelCount == 1
                ? kAudioChannelLayoutTag_Mono
                : kAudioChannelLayoutTag_Stereo
            status = CMAudioFormatDescriptionCreate(
                allocator: kCFAllocatorDefault,
                asbd: &asbd,
                layoutSize: MemoryLayout<AudioChannelLayout>.size,
                layout: &layout,
                magicCookieSize: 0,
                magicCookie: nil,
                extensions: nil,
                formatDescriptionOut: &description
            )
        } else {
            status = CMAudioFormatDescriptionCreate(
                allocator: kCFAllocatorDefault,
                asbd: &asbd,
                layoutSize: 0,
                layout: nil,
                magicCookieSize: 0,
                magicCookie: nil,
                extensions: nil,
                formatDescriptionOut: &description
            )
        }
        guard status == noErr, let description else {
            throw BuildError.coreMediaFailure(status)
        }
        return description
    }

    /// Packages a populated non-interleaved `AudioBufferList` into a data-ready interleaved Float32
    /// `CMSampleBuffer` via `CMAudioSampleBufferCreateReadyWithPacketDescriptions`.
    /// Core Media owns the newly allocated `CMBlockBuffer`, so callers may immediately reuse or free `bufferList`.
    static func makeSampleBuffer(
        bufferList: UnsafePointer<AudioBufferList>,
        frameCount: Int,
        format: PCMFormat,
        formatDescription: CMAudioFormatDescription? = nil,
        presentationTimeStamp: CMTime
    ) throws -> CMSampleBuffer {
        let channelCount = Int(format.channelCount)
        guard format.isValid, frameCount > 0, channelCount > 0 else { throw BuildError.invalidInput }

        let abl = UnsafeMutableAudioBufferListPointer(UnsafeMutablePointer(mutating: bufferList))
        guard abl.count == channelCount else { throw BuildError.invalidInput }
        let requiredBytes = frameCount * MemoryLayout<Float>.size

        if channelCount == 1 {
            guard let raw = abl[0].mData, Int(abl[0].mDataByteSize) >= requiredBytes else {
                throw BuildError.invalidInput
            }
            let src = raw.assumingMemoryBound(to: Float.self)
            let desc = try formatDescription ?? makeFormatDescription(for: format)
            let blockBuffer = try makeInterleavedBlockBuffer(frameCount: frameCount, channelCount: 1) { dst in
                memcpy(dst, src, requiredBytes)
            }
            return try createAudioSampleBuffer(
                blockBuffer: blockBuffer,
                formatDescription: desc,
                frameCount: frameCount,
                presentationTimeStamp: presentationTimeStamp
            )
        }

        if channelCount == 2 {
            guard let rawL = abl[0].mData, Int(abl[0].mDataByteSize) >= requiredBytes,
                  let rawR = abl[1].mData, Int(abl[1].mDataByteSize) >= requiredBytes else {
                throw BuildError.invalidInput
            }
            let l = rawL.assumingMemoryBound(to: Float.self)
            let r = rawR.assumingMemoryBound(to: Float.self)
            let desc = try formatDescription ?? makeFormatDescription(for: format)
            let blockBuffer = try makeInterleavedBlockBuffer(frameCount: frameCount, channelCount: 2) { dst in
                for i in 0..<frameCount {
                    dst[i * 2] = l[i]
                    dst[i * 2 + 1] = r[i]
                }
            }
            return try createAudioSampleBuffer(
                blockBuffer: blockBuffer,
                formatDescription: desc,
                frameCount: frameCount,
                presentationTimeStamp: presentationTimeStamp
            )
        }

        var channelPointers: [UnsafePointer<Float>] = []
        channelPointers.reserveCapacity(channelCount)
        for ch in 0..<channelCount {
            guard let raw = abl[ch].mData, Int(abl[ch].mDataByteSize) >= requiredBytes else {
                throw BuildError.invalidInput
            }
            channelPointers.append(UnsafePointer(raw.assumingMemoryBound(to: Float.self)))
        }

        return try buildInterleavedSampleBuffer(
            channelPointers: channelPointers,
            frameCount: frameCount,
            format: format,
            formatDescription: formatDescription,
            presentationTimeStamp: presentationTimeStamp
        )
    }

    /// Packages non-interleaved Float32 channel arrays into a data-ready interleaved Float32 `CMSampleBuffer`.
    static func makeSampleBuffer(
        channels: [[Float]],
        format: PCMFormat,
        formatDescription: CMAudioFormatDescription? = nil,
        presentationTimeStamp: CMTime
    ) throws -> CMSampleBuffer {
        let channelCount = Int(format.channelCount)
        guard format.isValid, channels.count == channelCount, let frameCount = channels.first?.count, frameCount > 0 else {
            throw BuildError.invalidInput
        }
        for ch in 0..<channelCount where channels[ch].count != frameCount {
            throw BuildError.invalidInput
        }

        let desc = try formatDescription ?? makeFormatDescription(for: format)
        let blockBuffer = try makeInterleavedBlockBuffer(frameCount: frameCount, channelCount: channelCount) { dst in
            if channelCount == 1 {
                channels[0].withUnsafeBufferPointer { src in
                    if let base = src.baseAddress {
                        memcpy(dst, base, frameCount * MemoryLayout<Float>.size)
                    }
                }
            } else if channelCount == 2 {
                channels[0].withUnsafeBufferPointer { left in
                    channels[1].withUnsafeBufferPointer { right in
                        guard let l = left.baseAddress, let r = right.baseAddress else { return }
                        for i in 0..<frameCount {
                            dst[i * 2] = l[i]
                            dst[i * 2 + 1] = r[i]
                        }
                    }
                }
            } else {
                for ch in 0..<channelCount {
                    channels[ch].withUnsafeBufferPointer { src in
                        guard let base = src.baseAddress else { return }
                        for i in 0..<frameCount {
                            dst[i * channelCount + ch] = base[i]
                        }
                    }
                }
            }
        }
        return try createAudioSampleBuffer(
            blockBuffer: blockBuffer,
            formatDescription: desc,
            frameCount: frameCount,
            presentationTimeStamp: presentationTimeStamp
        )
    }

    private static func buildInterleavedSampleBuffer(
        channelPointers: [UnsafePointer<Float>],
        frameCount: Int,
        format: PCMFormat,
        formatDescription: CMAudioFormatDescription?,
        presentationTimeStamp: CMTime
    ) throws -> CMSampleBuffer {
        let channelCount = channelPointers.count
        let desc = try formatDescription ?? makeFormatDescription(for: format)
        let blockBuffer = try makeInterleavedBlockBuffer(frameCount: frameCount, channelCount: channelCount) { dst in
            if channelCount == 1 {
                memcpy(dst, channelPointers[0], frameCount * MemoryLayout<Float>.size)
            } else if channelCount == 2 {
                let l = channelPointers[0]
                let r = channelPointers[1]
                for i in 0..<frameCount {
                    dst[i * 2] = l[i]
                    dst[i * 2 + 1] = r[i]
                }
            } else {
                for ch in 0..<channelCount {
                    let src = channelPointers[ch]
                    for i in 0..<frameCount {
                        dst[i * channelCount + ch] = src[i]
                    }
                }
            }
        }
        return try createAudioSampleBuffer(
            blockBuffer: blockBuffer,
            formatDescription: desc,
            frameCount: frameCount,
            presentationTimeStamp: presentationTimeStamp
        )
    }

    private static func makeInterleavedBlockBuffer(
        frameCount: Int,
        channelCount: Int,
        populate: (UnsafeMutablePointer<Float>) -> Void
    ) throws -> CMBlockBuffer {
        let byteLength = frameCount * channelCount * MemoryLayout<Float>.size
        var blockBuffer: CMBlockBuffer?
        let createStatus = CMBlockBufferCreateWithMemoryBlock(
            allocator: kCFAllocatorDefault,
            memoryBlock: nil,
            blockLength: byteLength,
            blockAllocator: nil,
            customBlockSource: nil,
            offsetToData: 0,
            dataLength: byteLength,
            flags: kCMBlockBufferAssureMemoryNowFlag,
            blockBufferOut: &blockBuffer
        )
        guard createStatus == kCMBlockBufferNoErr, let blockBuffer else {
            throw BuildError.coreMediaFailure(createStatus)
        }
        var dataPointer: UnsafeMutablePointer<CChar>?
        let ptrStatus = CMBlockBufferGetDataPointer(
            blockBuffer,
            atOffset: 0,
            lengthAtOffsetOut: nil,
            totalLengthOut: nil,
            dataPointerOut: &dataPointer
        )
        guard ptrStatus == kCMBlockBufferNoErr, let dataPointer else {
            throw BuildError.coreMediaFailure(ptrStatus)
        }
        let floatPointer = UnsafeMutableRawPointer(dataPointer).assumingMemoryBound(to: Float.self)
        populate(floatPointer)
        return blockBuffer
    }

    private static func createAudioSampleBuffer(
        blockBuffer: CMBlockBuffer,
        formatDescription: CMAudioFormatDescription,
        frameCount: Int,
        presentationTimeStamp: CMTime
    ) throws -> CMSampleBuffer {
        var sampleBuffer: CMSampleBuffer?
        let status = CMAudioSampleBufferCreateReadyWithPacketDescriptions(
            allocator: kCFAllocatorDefault,
            dataBuffer: blockBuffer,
            formatDescription: formatDescription,
            sampleCount: CMItemCount(frameCount),
            presentationTimeStamp: presentationTimeStamp,
            packetDescriptions: nil,
            sampleBufferOut: &sampleBuffer
        )
        guard status == noErr, let sampleBuffer else {
            throw BuildError.coreMediaFailure(status)
        }
        return sampleBuffer
    }

    /// Extracts non-interleaved Float32 channel arrays from a `CMSampleBuffer` (used by unit tests to verify
    /// exact rendered PCM samples, crossfades, and Voice Boost output vs. bit-identical bypass).
    static func extractChannels(from sampleBuffer: CMSampleBuffer) -> [[Float]]? {
        guard let formatDesc = CMSampleBufferGetFormatDescription(sampleBuffer),
              let asbdPtr = CMAudioFormatDescriptionGetStreamBasicDescription(formatDesc) else {
            return nil
        }
        let asbd = asbdPtr.pointee
        let channelCount = Int(asbd.mChannelsPerFrame)
        let frameCount = CMSampleBufferGetNumSamples(sampleBuffer)
        guard channelCount > 0, frameCount > 0 else { return nil }

        let isNonInterleaved = (asbd.mFormatFlags & kAudioFormatFlagIsNonInterleaved) != 0
        let bufferCount = isNonInterleaved ? channelCount : 1
        let abl = AudioBufferList.allocate(maximumBuffers: bufferCount)
        defer { free(abl.unsafeMutablePointer) }

        var blockBuffer: CMBlockBuffer?
        let status = CMSampleBufferGetAudioBufferListWithRetainedBlockBuffer(
            sampleBuffer,
            bufferListSizeNeededOut: nil,
            bufferListOut: abl.unsafeMutablePointer,
            bufferListSize: AudioBufferList.sizeInBytes(maximumBuffers: bufferCount),
            blockBufferAllocator: kCFAllocatorDefault,
            blockBufferMemoryAllocator: kCFAllocatorDefault,
            flags: kCMSampleBufferFlag_AudioBufferList_Assure16ByteAlignment,
            blockBufferOut: &blockBuffer
        )
        guard status == noErr else { return nil }

        return withExtendedLifetime(blockBuffer) {
            if isNonInterleaved {
                var result = Array(repeating: [Float](), count: channelCount)
                for ch in 0..<channelCount {
                    guard let raw = abl[ch].mData else { return nil }
                    let count = min(frameCount, Int(abl[ch].mDataByteSize) / MemoryLayout<Float>.size)
                    let ptr = raw.assumingMemoryBound(to: Float.self)
                    result[ch] = Array(UnsafeBufferPointer(start: ptr, count: count))
                }
                return result
            } else {
                guard let raw = abl[0].mData else { return nil }
                let totalSamples = Int(abl[0].mDataByteSize) / MemoryLayout<Float>.size
                let ptr = raw.assumingMemoryBound(to: Float.self)
                var result = Array(repeating: [Float](repeating: 0, count: frameCount), count: channelCount)
                for i in 0..<frameCount {
                    for ch in 0..<channelCount {
                        let idx = i * channelCount + ch
                        if idx < totalSamples {
                            result[ch][i] = ptr[idx]
                        }
                    }
                }
                return result
            }
        }
    }
}

/// Live `SampleBufferSink` backed by Apple's `AVSampleBufferAudioRenderer` and `AVSampleBufferRenderSynchronizer`.
final class AVSampleBufferSink: SampleBufferSink {
    private let lock = NSLock()
    private var synchronizer: AVSampleBufferRenderSynchronizer
    private var renderer: AVSampleBufferAudioRenderer
    private var configuredFormat: PCMFormat?
    private var flushObserver: NSObjectProtocol?
    private var statusObservation: NSKeyValueObservation?

    var onAutomaticFlush: (@Sendable (CMTime) -> Void)? {
        get { lock.withLock { _onAutomaticFlush } }
        set { lock.withLock { _onAutomaticFlush = newValue } }
    }
    var onFailure: (@Sendable (Error?) -> Void)? {
        get { lock.withLock { _onFailure } }
        set { lock.withLock { _onFailure = newValue } }
    }
    private var _onAutomaticFlush: (@Sendable (CMTime) -> Void)?
    private var _onFailure: (@Sendable (Error?) -> Void)?

    init() {
        let sync = AVSampleBufferRenderSynchronizer()
        let audio = AVSampleBufferAudioRenderer()
        audio.audioTimePitchAlgorithm = .timeDomain
        self.synchronizer = sync
        self.renderer = audio
        sync.addRenderer(audio)
        observeRenderer(audio)
    }

    deinit {
        detachRendererObservers()
        let audio = lock.withLock { renderer }
        audio.stopRequestingMediaData()
    }

    var currentTime: CMTime {
        let sync = lock.withLock { synchronizer }
        return sync.currentTime()
    }

    var rate: Float {
        let sync = lock.withLock { synchronizer }
        return sync.rate
    }

    var isReadyForMoreMediaData: Bool {
        let audio = lock.withLock { renderer }
        return audio.isReadyForMoreMediaData
    }

    var status: SampleBufferSinkStatus {
        let audio = lock.withLock { renderer }
        switch audio.status {
        case .unknown: return .unknown
        case .rendering: return .rendering
        case .failed: return .failed
        @unknown default: return .unknown
        }
    }

    var error: Error? {
        let audio = lock.withLock { renderer }
        return audio.error
    }

    func prepare(for format: PCMFormat) {
        let previousFormat = lock.withLock { configuredFormat }
        if previousFormat == nil {
            let audio = lock.withLock {
                configuredFormat = format
                return renderer
            }
            audio.audioTimePitchAlgorithm = .timeDomain
            return
        }
        guard previousFormat != format else { return }

        // Recreate the audio renderer cleanly when sample rate or channel count changes across episodes
        // so consecutive queued episodes never mismatch formats while locked.
        detachRendererObservers()
        let (sync, oldRenderer) = lock.withLock { (synchronizer, renderer) }
        oldRenderer.stopRequestingMediaData()
        oldRenderer.flush()
        sync.removeRenderer(oldRenderer, at: .invalid, completionHandler: nil)

        let newRenderer = AVSampleBufferAudioRenderer()
        newRenderer.audioTimePitchAlgorithm = .timeDomain
        lock.withLock {
            renderer = newRenderer
            configuredFormat = format
        }
        sync.addRenderer(newRenderer)
        observeRenderer(newRenderer)
    }

    func enqueue(_ sampleBuffer: CMSampleBuffer) {
        let audio = lock.withLock { renderer }
        audio.enqueue(sampleBuffer)
        if audio.status == .failed {
            onFailure?(audio.error)
        }
    }

    func requestMediaDataWhenReady(on queue: DispatchQueue, using block: @escaping @Sendable () -> Void) {
        let audio = lock.withLock { renderer }
        audio.requestMediaDataWhenReady(on: queue, using: block)
    }

    func stopRequestingMediaData() {
        let audio = lock.withLock { renderer }
        audio.stopRequestingMediaData()
    }

    func flush() {
        let audio = lock.withLock { renderer }
        audio.flush()
    }

    func setRate(_ rate: Float, time: CMTime) {
        let sync = lock.withLock { synchronizer }
        sync.setRate(rate, time: time)
    }

    func addPeriodicTimeObserver(
        forInterval interval: CMTime,
        queue: DispatchQueue,
        using block: @escaping @Sendable (CMTime) -> Void
    ) -> Any {
        let sync = lock.withLock { synchronizer }
        return sync.addPeriodicTimeObserver(forInterval: interval, queue: queue, using: block)
    }

    func addBoundaryTimeObserver(
        forTime time: CMTime,
        queue: DispatchQueue,
        using block: @escaping @Sendable () -> Void
    ) -> Any {
        let sync = lock.withLock { synchronizer }
        return sync.addBoundaryTimeObserver(forTimes: [NSValue(time: time)], queue: queue, using: block)
    }

    func removeTimeObserver(_ token: Any) {
        let sync = lock.withLock { synchronizer }
        sync.removeTimeObserver(token)
    }

    func rebuild() {
        detachRendererObservers()
        let oldRenderer = lock.withLock { renderer }
        oldRenderer.stopRequestingMediaData()
        oldRenderer.flush()

        let newSync = AVSampleBufferRenderSynchronizer()
        let newRenderer = AVSampleBufferAudioRenderer()
        newRenderer.audioTimePitchAlgorithm = .timeDomain
        lock.withLock {
            synchronizer = newSync
            renderer = newRenderer
            configuredFormat = nil
        }
        newSync.addRenderer(newRenderer)
        observeRenderer(newRenderer)
    }

    // MARK: - Renderer observation

    private func observeRenderer(_ audio: AVSampleBufferAudioRenderer) {
        let observer = NotificationCenter.default.addObserver(
            forName: .AVSampleBufferAudioRendererWasFlushedAutomatically,
            object: audio,
            queue: nil
        ) { [weak self] notification in
            let flushTime = (notification.userInfo?[AVSampleBufferAudioRendererFlushTimeKey] as? NSValue)?.timeValue ?? .invalid
            self?.onAutomaticFlush?(flushTime)
        }
        let statusKVO = audio.observe(\.status, options: [.new]) { [weak self] observed, _ in
            guard observed.status == .failed else { return }
            self?.onFailure?(observed.error)
        }
        lock.withLock {
            flushObserver = observer
            statusObservation = statusKVO
        }
    }

    private func detachRendererObservers() {
        let (observer, statusKVO) = lock.withLock { () -> (NSObjectProtocol?, NSKeyValueObservation?) in
            let obs = flushObserver
            let kvo = statusObservation
            flushObserver = nil
            statusObservation = nil
            return (obs, kvo)
        }
        if let observer {
            NotificationCenter.default.removeObserver(observer)
        }
        statusKVO?.invalidate()
    }
}
