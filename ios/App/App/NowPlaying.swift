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
        duration = [fileDuration, feedDuration].compactMap { $0 }.first { $0.isFinite && $0 > 0 }
        self.position = Self.within(position, length: duration)
        self.speed = speed
        self.rate = rate
    }

    /// Whether iOS, told this so many seconds ago, now shows a place other than where the episode is.
    func isOff(from now: NowPlaying, after seconds: TimeInterval) -> Bool {
        abs(now.position - Self.within(position + rate * seconds, length: duration)) > Self.slack
    }

    /// The nearest place to this in an episode of this length. Nil is not known.
    static func within(_ position: Double, length: Double?) -> Double {
        max(min(position, length ?? .infinity), 0)
    }
}
