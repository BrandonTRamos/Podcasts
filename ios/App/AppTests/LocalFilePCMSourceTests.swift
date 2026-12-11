import Foundation
import XCTest

final class LocalFilePCMSourceTests: XCTestCase {
    private func readAllFrames(from source: LocalFilePCMSource, chunkSize: Int = 4096) throws -> (chunks: [PCMChunk], totalFrames: Int64) {
        var chunks: [PCMChunk] = []
        var totalFrames: Int64 = 0
        while true {
            switch source.read(maxFrames: chunkSize) {
            case .frames(let chunk):
                chunks.append(chunk)
                totalFrames += Int64(chunk.frameCount)
            case .eof:
                return (chunks, totalFrames)
            case .waiting:
                XCTFail("Local file source should never return .waiting")
                return (chunks, totalFrames)
            case .fallback(let reason):
                XCTFail("Unexpected fallback on valid local fixture: \(reason)")
                return (chunks, totalFrames)
            case .failure(let error):
                throw error
            }
        }
    }

    func testDecodesMonoMP3ReportsDurationAndSeeksAccurately() throws {
        let url = try SyntheticAudioFixtures.writeMonoMP3()
        defer { try? FileManager.default.removeItem(at: url) }

        let source = LocalFilePCMSource(url: url)
        defer { source.close() }

        guard case .ready(let format, let duration, let actualStart) = source.open(at: 0) else {
            return XCTFail("Expected MP3 to open ready")
        }
        XCTAssertEqual(format, PCMFormat(sampleRate: 44_100, channelCount: 1))
        XCTAssertEqual(actualStart, 0, accuracy: 0.001)
        let dur = try XCTUnwrap(duration)
        XCTAssertEqual(dur, 4.5, accuracy: 0.15)

        let (chunks, totalFrames) = try readAllFrames(from: source)
        XCTAssertGreaterThan(chunks.count, 10)
        XCTAssertEqual(Double(totalFrames) / format.sampleRate, 4.5, accuracy: 0.15)
        // Verify strictly contiguous media frame stamps.
        for i in 1..<chunks.count {
            XCTAssertEqual(chunks[i].mediaStartFrame, chunks[i - 1].mediaEndFrame)
        }

        // Seek into speech burst 3 (~2.80 s) and verify non-silent audio arrives at the sought frame.
        guard case .ready(let seekActual) = source.seek(to: 2.80) else {
            return XCTFail("Expected MP3 seek to succeed")
        }
        XCTAssertEqual(seekActual, 2.80, accuracy: 0.05)

        guard case .frames(let afterSeek) = source.read(maxFrames: 4096) else {
            return XCTFail("Expected PCM frames after seek")
        }
        XCTAssertEqual(Double(afterSeek.mediaStartFrame) / format.sampleRate, seekActual, accuracy: 1e-4)
        let peak = afterSeek.channels[0].map(abs).max() ?? 0
        XCTAssertGreaterThan(peak, 0.05, "Seeking into speech burst 3 at 2.80 s must yield audible speech")
    }

    func testDecodesStereoM4AAccuratelyAcrossBothChannelsAndSeeks() throws {
        let url = try SyntheticAudioFixtures.writeStereoM4A()
        defer { try? FileManager.default.removeItem(at: url) }

        let source = LocalFilePCMSource(url: url)
        defer { source.close() }

        guard case .ready(let format, let duration, _) = source.open(at: 0) else {
            return XCTFail("Expected stereo M4A to open ready")
        }
        XCTAssertEqual(format, PCMFormat(sampleRate: 44_100, channelCount: 2))
        let dur = try XCTUnwrap(duration)
        XCTAssertEqual(dur, 4.5, accuracy: 0.15)

        let (chunks, totalFrames) = try readAllFrames(from: source)
        XCTAssertEqual(Double(totalFrames) / format.sampleRate, 4.5, accuracy: 0.15)
        XCTAssertTrue(chunks.allSatisfy { $0.channels.count == 2 })

        // Verify left and right channels carry distinct stereo content (600 Hz L vs 800 Hz R in speech burst 1).
        let firstSpeech = chunks[0]
        XCTAssertNotEqual(firstSpeech.channels[0], firstSpeech.channels[1])

        // Seek into silence 1 (~1.80 s) and verify decoded audio is silent.
        guard case .ready(let seekActual) = source.seek(to: 1.80) else {
            return XCTFail("Expected M4A seek to succeed")
        }
        XCTAssertEqual(seekActual, 1.80, accuracy: 0.05)
        guard case .frames(let silentChunk) = source.read(maxFrames: 4096) else {
            return XCTFail("Expected PCM frames after seek into silence")
        }
        let maxAbs = max(silentChunk.channels[0].map(abs).max() ?? 0, silentChunk.channels[1].map(abs).max() ?? 0)
        XCTAssertLessThan(maxAbs, 0.005, "Seeking into silence gap at 1.80 s must yield silent audio")
    }

    func testDecodesProgrammaticCAFFrameAccuratelyAndHandlesEOFSeek() throws {
        let url = try SyntheticAudioFixtures.writeCAF(
            sampleRate: 48_000,
            channelCount: 2,
            segments: [
                (0.5, -20.0, 1000.0),
                (1.0, nil, 0.0),
                (0.5, -20.0, 1500.0)
            ]
        )
        defer { try? FileManager.default.removeItem(at: url) }

        let source = LocalFilePCMSource(url: url)
        defer { source.close() }

        guard case .ready(let format, let duration, let actualStart) = source.open(at: 1.5) else {
            return XCTFail("Expected CAF to open at 1.5 s")
        }
        XCTAssertEqual(format, PCMFormat(sampleRate: 48_000, channelCount: 2))
        XCTAssertEqual(try XCTUnwrap(duration), 2.0, accuracy: 1e-4)
        XCTAssertEqual(actualStart, 1.5, accuracy: 1e-4)

        let (_, remainingFrames) = try readAllFrames(from: source)
        XCTAssertEqual(remainingFrames, 24_000, "0.5 s remaining at 48 kHz must equal 24,000 frames")

        // Seeking at or past EOF returns ready at duration and immediately yields .eof on read.
        guard case .ready(let atEnd) = source.seek(to: 5.0) else {
            return XCTFail("Expected EOF seek to clamp cleanly")
        }
        XCTAssertEqual(atEnd, 2.0, accuracy: 1e-4)
        if case .eof = source.read(maxFrames: 1024) {
            // Expected
        } else {
            XCTFail("Expected .eof when reading past file end")
        }
    }

    func testCorruptAndMissingFilesReturnSanitizedOSStatusFailure() throws {
        let missing = FileManager.default.temporaryDirectory.appending(path: "\(UUID().uuidString)-missing.mp3")
        let missingSource = LocalFilePCMSource(url: missing)
        if case .failure(let error) = missingSource.open(at: 0) {
            let failure = Failure(error)
            XCTAssertTrue(failure.summary.contains("NSOSStatusErrorDomain"))
        } else {
            XCTFail("Expected missing file to fail cleanly")
        }

        let broken = FileManager.default.temporaryDirectory.appending(path: "\(UUID().uuidString)-broken.m4a")
        try Data("not an audio file".utf8).write(to: broken)
        defer { try? FileManager.default.removeItem(at: broken) }

        let brokenSource = LocalFilePCMSource(url: broken)
        if case .failure(let error) = brokenSource.open(at: 0) {
            let failure = Failure(error)
            XCTAssertTrue(failure.summary.contains("NSOSStatusErrorDomain"))
        } else {
            XCTFail("Expected corrupt file to fail cleanly")
        }
    }
}
