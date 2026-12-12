import Foundation

enum BookStreamError: Error {
    case unsupported, reconnect, range, network, decoding

    var logWord: StaticString {
        switch self {
        case .unsupported: return "unsupported"
        case .reconnect: return "authorization"
        case .range: return "range"
        case .network: return "network"
        case .decoding: return "decoding"
        }
    }
}

struct BookStream: Sendable {
    static let chunkSize: Int64 = 256 * 1024
    let format: String
    let length: Int64
    var chapters: [FoundChapter] = []
    let read: @Sendable (Range<Int64>) async throws -> Data
}

/// Listener actions on the bridge. The playback log keeps the finer failure reason.
enum BookPlaybackProblem: String {
    case expired, unsupported, unavailable

    init(_ failure: BookStreamError?) {
        switch failure {
        case .reconnect: self = .expired
        case .unsupported: self = .unsupported
        default: self = .unavailable
        }
    }
}
