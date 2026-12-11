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

/// Builds and inspects canonical non-interleaved 32-bit float PCM `CMSampleBuffer`s with 16-byte alignment.
enum PCMSampleBufferBuilder {
    enum BuildError: Error, Equatable {
        case invalidInput
        case coreMediaFailure(OSStatus)
    }

    static func makeFormatDescription(for format: PCMFormat) throws -> CMAudioFormatDescription {
        guard format.isValid else { throw BuildError.invalidInput }
        var asbd = format.float32NonInterleavedASBD
        var description: CMAudioFormatDescription?
        let status = CMAudioFormatDescriptionCreate(
            allocator: kCFAllocatorDefault,
            asbd: &asbd,
            layoutSize: 0,
            layout: nil,
            magicCookieSize: 0,
            magicCookie: nil,
            extensions: nil,
            formatDescriptionOut: &description
        )
        guard status == noErr, let description else {
            throw BuildError.coreMediaFailure(status)
        }
        return description
    }

    /// Packages a populated non-interleaved `AudioBufferList` into a data-ready `CMSampleBuffer`.
    /// Core Media copies the sample bytes into a newly allocated 16-byte-aligned `CMBlockBuffer` owned by
    /// the returned `CMSampleBuffer`, so callers may immediately reuse or free `bufferList`.
    static func makeSampleBuffer(
        bufferList: UnsafePointer<AudioBufferList>,
        frameCount: Int,
        format: PCMFormat,
        formatDescription: CMAudioFormatDescription? = nil,
        presentationTimeStamp: CMTime
    ) throws -> CMSampleBuffer {
        guard format.isValid, frameCount > 0 else { throw BuildError.invalidInput }
        let desc = try formatDescription ?? makeFormatDescription(for: format)
        let timescale = CMTimeScale(max(1, Int32(format.sampleRate.rounded())))
        var timing = CMSampleTimingInfo(
            duration: CMTime(value: 1, timescale: timescale),
            presentationTimeStamp: presentationTimeStamp,
            decodeTimeStamp: .invalid
        )

        var sampleBuffer: CMSampleBuffer?
        let createStatus = CMSampleBufferCreate(
            allocator: kCFAllocatorDefault,
            dataBuffer: nil,
            dataReady: false,
            makeDataReadyCallback: nil,
            refcon: nil,
            formatDescription: desc,
            sampleCount: CMItemCount(frameCount),
            sampleTimingEntryCount: 1,
            sampleTimingArray: &timing,
            sampleSizeEntryCount: 0,
            sampleSizeArray: nil,
            sampleBufferOut: &sampleBuffer
        )
        guard createStatus == noErr, let sampleBuffer else {
            throw BuildError.coreMediaFailure(createStatus)
        }

        let setStatus = CMSampleBufferSetDataBufferFromAudioBufferList(
            sampleBuffer,
            blockBufferAllocator: kCFAllocatorDefault,
            blockBufferMemoryAllocator: kCFAllocatorDefault,
            flags: kCMSampleBufferFlag_AudioBufferList_Assure16ByteAlignment,
            bufferList: bufferList
        )
        guard setStatus == noErr else {
            throw BuildError.coreMediaFailure(setStatus)
        }

        if !CMSampleBufferDataIsReady(sampleBuffer) {
            let readyStatus = CMSampleBufferSetDataReady(sampleBuffer)
            guard readyStatus == noErr else {
                throw BuildError.coreMediaFailure(readyStatus)
            }
        }
        return sampleBuffer
    }

    /// Packages non-interleaved Float32 channel arrays into a data-ready `CMSampleBuffer`.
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

        let floatSize = MemoryLayout<Float>.size
        let flat = UnsafeMutablePointer<Float>.allocate(capacity: channelCount * frameCount)
        defer { flat.deallocate() }

        let abl = AudioBufferList.allocate(maximumBuffers: channelCount)
        defer { free(abl.unsafeMutablePointer) }

        let byteSize = UInt32(frameCount * floatSize)
        for ch in 0..<channelCount {
            let dst = flat.advanced(by: ch * frameCount)
            channels[ch].withUnsafeBufferPointer { src in
                if let base = src.baseAddress {
                    memcpy(dst, base, frameCount * floatSize)
                }
            }
            abl[ch] = AudioBuffer(
                mNumberChannels: 1,
                mDataByteSize: byteSize,
                mData: UnsafeMutableRawPointer(dst)
            )
        }

        return try makeSampleBuffer(
            bufferList: UnsafePointer(abl.unsafeMutablePointer),
            frameCount: frameCount,
            format: format,
            formatDescription: formatDescription,
            presentationTimeStamp: presentationTimeStamp
        )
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
            forName: AVSampleBufferAudioRenderer.wasFlushedAutomaticallyNotification,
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
