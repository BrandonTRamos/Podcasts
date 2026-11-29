import Foundation

/// Which of an episode's files to play: its copy stored on the phone, if it
/// has one that can be played, and otherwise its stream.
struct EpisodeSource {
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

    /// Whether the network is why what was last chosen has failed, and not the file. With no network, it is, whatever
    /// the error says. It never is for a copy, which needs none: taken for a lost network, a damaged copy would be
    /// tried again and again, and the listener never told.
    func isNetworkAtFault(for failure: Failure, isOnline: Bool) -> Bool {
        !isCopy && (failure.isNetwork || !isOnline)
    }
}
