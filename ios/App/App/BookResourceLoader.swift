import AVFoundation
import Foundation

/// One loader per player item. Delegate callbacks, responses and cancellation all run
/// on main. Only the native shelf and URLSession handle credentials and HTTP.
@MainActor
final class BookResourceLoader: NSObject, @preconcurrency AVAssetResourceLoaderDelegate {
    private let stream: BookStream
    private var reads: [ObjectIdentifier: Task<Void, Never>] = [:]
    private var stopped = false
    var onFailure: ((BookStreamError) -> Void)?

    init(_ stream: BookStream) {
        self.stream = stream
    }

    func cancel() {
        stopped = true
        for read in reads.values { read.cancel() }
        reads.removeAll()
    }

    func resourceLoader(_ resourceLoader: AVAssetResourceLoader,
                        didCancel loadingRequest: AVAssetResourceLoadingRequest) {
        reads.removeValue(forKey: ObjectIdentifier(loadingRequest))?.cancel()
    }

    func resourceLoader(_ resourceLoader: AVAssetResourceLoader,
                        shouldWaitForLoadingOfRequestedResource request: AVAssetResourceLoadingRequest) -> Bool {
        guard !stopped else { return false }
        if let info = request.contentInformationRequest {
            info.contentType = (stream.format == "MP3" ? AVFileType.mp3 : AVFileType.m4a).rawValue
            info.contentLength = stream.length
            info.isByteRangeAccessSupported = true
        }
        guard let data = request.dataRequest else {
            request.finishLoading()
            return true
        }

        let id = ObjectIdentifier(request)
        reads[id] = Task {
            defer { reads[id] = nil }
            do {
                var offset = max(data.requestedOffset, data.currentOffset)
                guard offset >= 0, offset <= stream.length, data.requestedOffset >= 0 else {
                    throw BookStreamError.range
                }
                let end = data.requestsAllDataToEndOfResource ? stream.length :
                    data.requestedOffset + min(Int64(data.requestedLength), stream.length - data.requestedOffset)
                while offset < end {
                    try Task.checkCancellation()
                    let next = offset + min(BookStream.chunkSize, end - offset)
                    let bytes = try await stream.read(offset..<next)
                    guard !Task.isCancelled, !request.isCancelled else { return }
                    data.respond(with: bytes)
                    offset = next
                }
                if !request.isCancelled && !Task.isCancelled { request.finishLoading() }
            } catch {
                guard !Task.isCancelled, !request.isCancelled else { return }
                if error is CancellationError {
                    request.finishLoading(with: CancellationError())
                } else {
                    let problem = error as? BookStreamError ?? .network
                    request.finishLoading(with: problem)
                    onFailure?(problem)
                }
            }
        }
        return true
    }
}
