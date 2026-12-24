import Foundation

/// What the lock screen is told of the episode. iOS moves the position on by
/// itself from there, at the rate it was told.
struct NowPlaying {
    let title: String
    let podcast: String?
    /// In seconds: the file's own once known, the feed's until then, or nil if neither says.
    let duration: Double?
    /// Never past the end, which a feed's understated length would allow.
    let position: Double
    /// The speed it plays at when it plays.
    let speed: Double
    /// The speed now: 0 unless sound is coming out.
    let rate: Double

    /// How far, in seconds, what iOS shows may be from the true position.
    private static let slack = 1.0

    init(
        title: String, podcast: String?, position: Double, fileDuration: Double?, feedDuration: Double?,
        speed: Double, rate: Double
    ) {
        self.title = title
        self.podcast = podcast
        if let fileDuration, fileDuration.isFinite, fileDuration > 0 {
            duration = fileDuration
        } else if let feedDuration, feedDuration.isFinite, feedDuration > 0 {
            duration = feedDuration
        } else {
            duration = nil
        }
        self.position = Place.within(position, length: duration)
        self.speed = speed
        self.rate = rate
    }

    /// Whether iOS, told this so many seconds ago, now shows a place other than where the episode is.
    func isOff(from now: NowPlaying, after seconds: TimeInterval) -> Bool {
        abs(now.position - Place.within(position + rate * seconds, length: duration)) > Self.slack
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
