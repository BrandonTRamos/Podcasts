import Foundation

/// Which of an episode's files to play: its copy stored on the phone, if it
/// has one that can be played, and otherwise its stream.
struct EpisodeSource {
    /// How far before the end, in seconds, to bring back a place that is at or past it.
    private static let beforeEnd = 5.0

    /// On the publisher's host. Nil if its address isn't valid.
    let stream: URL?
    /// What was last chosen.
    private(set) var current: URL?
    /// A copy that never became ready to play.
    private var unplayable: URL?

    init(stream: URL?) {
        self.stream = stream
    }

    var isCopy: Bool { current?.isFileURL == true }

    /// Whether this copy should be played in place of what was last chosen.
    func shouldChange(to copy: URL?) -> Bool {
        guard let copy, copy != unplayable else { return false }
        return copy != current
    }

    /// Chooses the file to load, given the copy that there is now, if any.
    mutating func choose(copy: URL?) -> URL? {
        current = copy == nil || copy == unplayable ? stream : copy
        return current
    }

    /// What was chosen has failed, and had never become ready. Returns whether the stream should be tried in its place:
    /// a host can send something that can't be played as a file.
    mutating func neverBecameReady() -> Bool {
        guard isCopy else { return false }
        unplayable = current
        return true
    }

    /// Where to play on from in a file of this length, for a place that may be from another file (`Place.Fit`). A
    /// stream or a copy can be shorter than the file that it is from, probably as each has its own adverts. At or
    /// past its end, the episode would end at once, with nothing played.
    static func place(_ place: Double, length: Double) -> Double {
        guard length.isFinite, length > 0, place >= length else { return place }
        return max(length - beforeEnd, 0)
    }

    /// The same, where the episode did end at once. Its length wasn't known before then, or was wrong.
    static func broughtBack(_ place: Double, length: Double) -> Double {
        let isLengthKnown = length.isFinite && length > 0
        return max((isLengthKnown ? min(place, length) : place) - beforeEnd, 0)
    }
}
