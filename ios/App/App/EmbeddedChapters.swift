import Foundation

/// One chapter as the audio file gave it (`ChapterReader`).
struct FoundChapter {
    /// Seconds from the start, as the file says.
    let start: Double
    let title: String?
}

/// A chapter held in the loaded file, as JavaScript is told of it (`NativeChapter` in `src/native/audio.ts`).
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
        var starts = Set<Double>()
        let kept = found
            .filter { $0.start.isFinite && $0.start >= 0 }
            .enumerated()
            // By start, and by the file's order between those that start together.
            .sorted { ($0.element.start, $0.offset) < ($1.element.start, $1.offset) }
            .map(\.element)
            .filter { starts.insert($0.start).inserted }
            .prefix(mostChapters)
        guard kept.count >= 2 else { return [] }
        return kept.enumerated().map { index, chapter in
            let title = String(trimmed(chapter.title ?? "").prefix(longestTitle))
            return EmbeddedChapter(start: chapter.start, title: title.isEmpty ? "Chapter \(index + 1)" : trimmed(title))
        }
    }

    private static func trimmed(_ text: String) -> String {
        text.trimmingCharacters(in: .whitespacesAndNewlines)
    }
}
