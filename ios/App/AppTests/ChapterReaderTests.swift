import AVFoundation
import XCTest

/// Reads two small files through Apple's real API, as the phone does: an MP4 and an MP3, each with three chapters
/// ("Hello" at 0 s, "The middle" at 1 s and "Goodbye" at 2 s) in three seconds of silence. What it found is in
/// docs/iphone/native-audio.md ("Embedded chapters"). The files were made with ffmpeg 6, from a metadata file
/// listing those chapters:
///
///     ffmpeg -f lavfi -t 3 -i anullsrc=r=8000:cl=mono -i chapters.txt -map 0:a -map_metadata 1 -map_chapters 1 \
///         -c:a aac -b:a 8k chapters.m4a
///     ffmpeg -f lavfi -t 3 -i anullsrc=r=8000:cl=mono -i chapters.txt -map 0:a -map_metadata 1 -map_chapters 1 \
///         -c:a libmp3lame -b:a 8k -id3v2_version 3 -write_xing 0 chapters.mp3
///
/// The MP4 has a QuickTime chapter track and a Nero `chpl` box. The MP3 has ID3v2.3 `CHAP` and `CTOC` frames.
final class ChapterReaderTests: XCTestCase {
    private let three = [
        EmbeddedChapter(start: 0, title: "Hello"),
        EmbeddedChapter(start: 1, title: "The middle"),
        EmbeddedChapter(start: 2, title: "Goodbye")
    ]

    private func read(_ name: String) async throws -> [FoundChapter] {
        let url = try SyntheticAudioFixtures.resource(name)
        let found = try await ChapterReader.read(AVURLAsset(url: url))
        // For the job's log, which is where what Apple read is found.
        print("\(name): \(found.count) chapters found: \(found.map { "\($0.start) \($0.title ?? "untitled")" })")
        return found
    }

    private func near(_ chapters: [EmbeddedChapter]) -> [EmbeddedChapter] {
        // To the millisecond, as a file's time scale can make a start a hair off.
        chapters.map { EmbeddedChapter(start: ($0.start * 1000).rounded() / 1000, title: $0.title) }
    }

    func testReadsTheChaptersOfAnMP4() async throws {
        let found = try await read("chapters.m4a")
        XCTAssertEqual(near(EmbeddedChapters.reported(found)), three)
    }

    func testReadsTheChaptersOfAnMP3() async throws {
        let found = try await read("chapters.mp3")
        XCTAssertEqual(near(EmbeddedChapters.reported(found)), three)
    }

    func testFindsNoneInAFileThatIsNotAudio() async throws {
        let url = FileManager.default.temporaryDirectory.appending(path: "\(UUID().uuidString)-broken.m4a")
        try Data("not audio".utf8).write(to: url)
        defer { try? FileManager.default.removeItem(at: url) }
        // It may throw, or find none: either way, nothing is reported.
        let found = try? await ChapterReader.read(AVURLAsset(url: url))
        XCTAssertEqual(EmbeddedChapters.reported(found ?? []), [])
    }
}
