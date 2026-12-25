import Foundation

extension QueuePlayer {
    /// Delivered before any queue advancement, including for the last break. Recovery
    /// must refer to this recording even if another item is playing by then.
    struct AdSkip {
        let episode: Item
        let manifest: PreparedManifest
        let interval: PreparedManifest.Interval
    }

    struct Item: QueueItem {
        let id: String
        let podcastId: String
        /// Its stream's, which is `https`. Nil if the address given was not valid.
        let url: URL?
        let title: String
        /// As JavaScript gave it, for a page that joins later to show.
        let episode: [String: Any]

        var podcast: String? { episode["podcastTitle"] as? String }
        var artwork: URL? { (episode["artworkUrl"] as? String).flatMap { URL(string: $0) } }
        /// From the feed, in seconds.
        var duration: Double? { episode["durationSeconds"] as? Double }
    }
}

extension QueuePlayer {
    enum Control: Sendable {
        case play
        case pause
        case togglePlayPause
        /// `offered` is how many seconds iOS says to move by, which is only recorded.
        case skipBack(offered: Double)
        case skipForward(offered: Double)
        /// The scrubber was moved here, in seconds.
        case seek(to: Double)
        case next

        /// What its line in the playback log says.
        var details: LogDetails {
            switch self {
            case .play: return ["control": "play"]
            case .pause: return ["control": "pause"]
            case .togglePlayPause: return ["control": "toggle"]
            case .skipBack(let offered): return ["control": "skip-back", "offered": .seconds(offered)]
            case .skipForward(let offered): return ["control": "skip-forward", "offered": .seconds(offered)]
            case .seek(let seconds): return ["control": "seek", "to": .seconds(seconds)]
            case .next: return ["control": "next"]
            }
        }
    }
}
