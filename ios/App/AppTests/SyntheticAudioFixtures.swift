import AVFoundation
import Foundation
import XCTest

/// Reusable synthetic MP3, M4A/AAC, and CAF audio fixtures for `AppTests` with known speech bursts and silent gaps.
///
/// Layout of `mono44kMP3` and `stereo44kM4A` (4.50 s total at 44.1 kHz, speech at -18 dBFS, silence at -inf dBFS):
/// - 0.00 - 0.50 s: speech burst 1 (600 Hz L / 800 Hz R)
/// - 0.50 - 0.64 s: short natural pause (140 ms, < 200 ms -> preserved untouched at 1.0x)
/// - 0.64 - 1.14 s: speech burst 2 (900 Hz L / 1100 Hz R)
/// - 1.14 - 2.64 s: sustained silence 1 (1.50 s -> trimmed ~1.28 s at 1.0x)
/// - 2.64 - 3.14 s: speech burst 3 (1200 Hz L / 1400 Hz R)
/// - 3.14 - 4.14 s: sustained silence 2 (1.00 s -> trimmed ~0.78 s at 1.0x)
/// - 4.14 - 4.50 s: speech burst 4 (1500 Hz L / 1700 Hz R)
final class SyntheticAudioFixtures: NSObject {
    static func writeMonoMP3() throws -> URL {
        try copy("mono44k.mp3")
    }

    static func writeStereoM4A() throws -> URL {
        try copy("stereo44k.m4a")
    }

    static func mono44kMP3Data() throws -> Data {
        try Data(contentsOf: resource("mono44k.mp3"))
    }

    static func stereo44kM4AData() throws -> Data {
        try Data(contentsOf: resource("stereo44k.m4a"))
    }

    /// 6.00 s mono 44.1 kHz CBR 96 kbps MP3 (~72 KB, no Xing header) with two sustained silences (1.50 s, 1.20 s)
    /// and one short 140 ms pause. Exceeds the 32 KB streaming startup threshold for chunked startup & Range seek tests.
    static func cbr96kMP3Data() throws -> Data {
        try Data(contentsOf: resource("cbr96k.mp3"))
    }

    /// 6.00 s mono 44.1 kHz VBR MP3 with Xing header.
    static func vbrMP3Data() throws -> Data {
        try Data(contentsOf: resource("vbr.mp3"))
    }

    /// 6.00 s mono 44.1 kHz raw ADTS AAC stream.
    static func adtsAACData() throws -> Data {
        try Data(contentsOf: resource("adts.aac"))
    }

    /// 6.00 s mono 44.1 kHz non-optimized M4A (`ftyp` -> `mdat` -> `moov` at EOF, `moov` past 32 KB).
    static func nonOptimizedM4AData() throws -> Data {
        try Data(contentsOf: resource("nonOptimized.m4a"))
    }

    /// Writes a programmatic linear-PCM `.caf` file with explicit speech/silence segments (or custom room tone).
    static func writeCAF(
        sampleRate: Double = 48_000,
        channelCount: UInt32 = 1,
        segments: [(seconds: Double, dbfs: Double?, frequencyHz: Double)]
    ) throws -> URL {
        let url = FileManager.default.temporaryDirectory.appending(path: "\(UUID().uuidString)-fixture.caf")
        let format = try XCTUnwrap(
            AVAudioFormat(
                commonFormat: .pcmFormatFloat32,
                sampleRate: sampleRate,
                channels: AVAudioChannelCount(channelCount),
                interleaved: false
            )
        )
        let file = try AVAudioFile(
            forWriting: url,
            settings: format.settings,
            commonFormat: .pcmFormatFloat32,
            interleaved: false
        )
        let totalFrames = segments.reduce(0) { $0 + Int(($1.seconds * sampleRate).rounded()) }
        let buffer = try XCTUnwrap(
            AVAudioPCMBuffer(pcmFormat: format, frameCapacity: AVAudioFrameCount(max(totalFrames, 1)))
        )
        buffer.frameLength = AVAudioFrameCount(totalFrames)
        let channelData = try XCTUnwrap(buffer.floatChannelData)

        var offset = 0
        for segment in segments {
            let frames = Int((segment.seconds * sampleRate).rounded())
            if let dbfs = segment.dbfs {
                let rms = pow(10.0, dbfs / 20.0)
                let amplitude = Float(rms * sqrt(2.0))
                for ch in 0..<Int(channelCount) {
                    let freq = segment.frequencyHz + Double(ch) * 200.0
                    let step = 2.0 * Double.pi * freq / sampleRate
                    for i in 0..<frames {
                        channelData[ch][offset + i] = amplitude * Float(sin(step * Double(i)))
                    }
                }
            } else {
                for ch in 0..<Int(channelCount) {
                    for i in 0..<frames {
                        channelData[ch][offset + i] = 0.0
                    }
                }
            }
            offset += frames
        }
        try file.write(from: buffer)
        return url
    }

    /// Xcode copies this folder into AppTests only. Tests that remove a file
    /// after playing it always get a private copy.
    static func resource(_ name: String) throws -> URL {
        try XCTUnwrap(Bundle(for: SyntheticAudioFixtures.self).url(forResource: name, withExtension: nil, subdirectory: "Fixtures"))
    }

    private static func copy(_ name: String) throws -> URL {
        let url = FileManager.default.temporaryDirectory.appending(path: "\(UUID().uuidString)-\(name)")
        try FileManager.default.copyItem(at: resource(name), to: url)
        return url
    }
}
