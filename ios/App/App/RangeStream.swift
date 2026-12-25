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

/// Supported containers for private range requests. M4B is book-only.
enum RangeAudioFormat: String, Sendable {
    case mp3 = "MP3", m4a = "M4A", m4b = "M4B", wav = "WAV"

    var mimeType: String {
        switch self {
        case .mp3: return "audio/mpeg"
        case .m4a, .m4b: return "audio/mp4"
        case .wav: return "audio/wav"
        }
    }
}

struct RangeStream: Sendable {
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
