import AVFoundation

/// Reads the chapters held in an audio file with Apple's own API. It needs nothing that macOS lacks, so the tests read
/// real files through it (`ChapterReaderTests`). What Apple reads, and what it doesn't, is in docs/iphone/embedded-chapters.md.
enum ChapterReader {
    /// The chapters in the file, as it gives them: none if it holds none. Throws if it can't be read. Called from the
    /// main actor, the work is done off it, and playback never waits for it.
    @concurrent static func read(_ asset: AVAsset) async throws -> [FoundChapter] {
        var groups = try await asset.loadChapterMetadataGroups(bestMatchingPreferredLanguages: Locale.preferredLanguages)
        // A file's chapters can be in a language that the phone's don't match, or in none.
        if groups.isEmpty, let locale = try await asset.load(.availableChapterLocales).first {
            groups = try await asset.loadChapterMetadataGroups(withTitleLocale: locale, containingItemsWithCommonKeys: [])
        }
        var found: [FoundChapter] = []
        for group in groups {
            let titleItem = AVMetadataItem.metadataItems(from: group.items, filteredByIdentifier: .commonIdentifierTitle)
                .first
            let title = try await titleItem?.load(.stringValue)
            found.append(FoundChapter(start: group.timeRange.start.seconds, title: title))
        }
        return found
    }
}
