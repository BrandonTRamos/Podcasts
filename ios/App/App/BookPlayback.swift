import Foundation

/// One loaded recording, retained across network retries. The engine owns
/// transport and Place owns absolute seconds for both kinds of recording.
final class BookPlayback {
    let metadata: CatalogBook
    let owner: String
    var seeking = false
    var lastSeekAt = Date.distantPast
    var problem: BookPlaybackProblem?
    var embedded: [FoundChapter] = []
    private var nextCheckpoint: ContinuousClock.Instant?

    init(_ metadata: CatalogBook, owner: String) {
        self.metadata = metadata
        self.owner = owner
    }

    func matches(id: String, owner: String) -> Bool {
        metadata.id == id && self.owner == owner
    }

    func started(at now: ContinuousClock.Instant) {
        nextCheckpoint = now.advanced(by: .seconds(60))
    }

    func checkpointDue(at now: ContinuousClock.Instant) -> Bool {
        guard let nextCheckpoint, now >= nextCheckpoint else { return false }
        started(at: now)
        return true
    }

    func chapters(catalog: [FoundChapter], duration: Double?) -> (selected: [EmbeddedChapter], needsEmbedded: Bool) {
        let length = duration ?? metadata.duration
        let primary = EmbeddedChapters.forBook(catalog, duration: length)
        if !primary.isEmpty { return (primary, false) }
        return (EmbeddedChapters.forBook(embedded, duration: length), length > 0)
    }
}
