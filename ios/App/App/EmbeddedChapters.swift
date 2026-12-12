import Foundation

/// A marker from the catalog or the audio file, before the recording length is known.
struct FoundChapter: Codable, Sendable {
    /// Seconds from the start, as the file says.
    let start: Double
    let title: String?
}

/// A chapter of the loaded recording, as JavaScript is told of it (`NativeChapter` in `src/native/audio.ts`).
struct EmbeddedChapter: Equatable {
    /// Seconds from the start.
    let start: Double
    let title: String

    var forJavaScript: [String: Any] { ["start": start, "title": title] }
}

/// Turns what a file gave into the chapters reported. They go with every state that JavaScript is told of, about
/// twice a second while playing, so there are limits to keep that small.
enum EmbeddedChapters {
    static let mostChapters = 100
    static let longestTitle = 200

    /// Starts that are seconds from the start, in order, one chapter for each, the first 100. Titles are trimmed and
    /// cut to 200 characters, and one with none is named by its place. Fewer than two is none.
    static func reported(_ found: [FoundChapter]) -> [EmbeddedChapter] {
        let kept = ordered(found).prefix(mostChapters)
        guard kept.count >= 2 else { return [] }
        return kept.enumerated().map { index, chapter in
            let title = String(trimmed(chapter.title ?? "").prefix(longestTitle))
            return EmbeddedChapter(start: chapter.start, title: title.isEmpty ? "Chapter \(index + 1)" : trimmed(title))
        }
    }

    /// A usable source has at least two distinct starts, like an episode. Books keep
    /// their full table of contents and replace purely numeric labels in playback order.
    static func forBook(_ found: [FoundChapter], duration: Double) -> [EmbeddedChapter] {
        let kept = ordered(found.filter { $0.start < duration })
        guard kept.count >= 2 else { return [] }
        return kept.enumerated().map { index, chapter in
            let title = trimmed(chapter.title ?? "")
            let numbered = title.allSatisfy { $0.isNumber }
            return EmbeddedChapter(start: chapter.start, title: numbered ? "Chapter \(index + 1)" : title)
        }
    }

    private static func ordered(_ found: [FoundChapter]) -> [FoundChapter] {
        var starts = Set<Double>()
        return found
            .filter { $0.start.isFinite && $0.start >= 0 }
            .enumerated()
            // By start, and by the file's order between those that start together.
            .sorted { ($0.element.start, $0.offset) < ($1.element.start, $1.offset) }
            .map(\.element)
            .filter { starts.insert($0.start).inserted }
    }

    private static func trimmed(_ text: String) -> String {
        text.trimmingCharacters(in: .whitespacesAndNewlines)
    }
}
