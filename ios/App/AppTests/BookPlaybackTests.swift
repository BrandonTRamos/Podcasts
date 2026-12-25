import AVFoundation
import MediaToolbox
import Synchronization
import XCTest

/// Ten minutes of 330 Hz, changing to 1320 Hz for the last two minutes.
/// The MP3 tiles are 50 independent frames each, generated for f = 330 and 1320 with
/// ffmpeg -f lavfi -i "sine=frequency=$f:sample_rate=48000:duration=1.176" -c:a libmp3lame
///   -b:a 96k -reservoir 0 -write_xing 0 -id3v2_version 0 tone$f.mp3
private enum BookTones {
    static func recording(_ format: String) throws -> Data {
        if format == "mp3" {
            let low = try Data(contentsOf: SyntheticAudioFixtures.resource("tone330.mp3"))
            let high = try Data(contentsOf: SyntheticAudioFixtures.resource("tone1320.mp3"))
            var bytes = Data()
            for i in 0..<500 { bytes.append(i < 400 ? low : high) }
            return bytes
        }
        // Use the same fast-start AAC file for M4A and M4B. The index must be in
        // the first chunk so startup never depends on a tail probe racing the
        // intentionally unanswered middle range. Keep the 7 MB recording compressed.
        // FFmpeg: encode each sine above as 96k AAC/ADTS. Copy 25 packets at
        // 0.32 s from each, repeat the low tile 900 times and the high tile 225,
        // then remux with -c copy -movflags +faststart and store as raw DEFLATE.
        let url = try SyntheticAudioFixtures.resource("bookTones.m4a.deflate")
        let compressed = try Data(contentsOf: url) as NSData
        let bytes = try compressed.decompressed(using: .zlib) as Data
        let prefix = bytes.prefix(Int(RangeStream.chunkSize))
        let index = try XCTUnwrap(prefix.range(of: Data("moov".utf8)))
        let media = try XCTUnwrap(prefix.range(of: Data("mdat".utf8)))
        XCTAssertLessThan(index.lowerBound, media.lowerBound)
        return bytes
    }
}

/// Observe the standard player's actual decoded PCM before output. No assertions or
/// allocations on the real-time callback. Count rising crossings above the noise floor.
private final class ToneProbe {
    let frequency = Atomic<Int>(0)
    private var rate = 0.0

    @MainActor
    func attach(to item: AVPlayerItem) async throws {
        let tracks = try await item.asset.loadTracks(withMediaType: .audio)
        let parameters = AVMutableAudioMixInputParameters(track: try XCTUnwrap(tracks.first))
        var callbacks = MTAudioProcessingTapCallbacks(
            version: kMTAudioProcessingTapCallbacksVersion_0,
            clientInfo: Unmanaged.passUnretained(self).toOpaque(),
            init: { _, info, storage in
                let probe = Unmanaged<ToneProbe>.fromOpaque(info!).takeUnretainedValue()
                storage.pointee = Unmanaged.passRetained(probe).toOpaque()
            },
            finalize: { tap in
                Unmanaged<ToneProbe>.fromOpaque(MTAudioProcessingTapGetStorage(tap)).release()
            },
            prepare: { tap, _, description in
                let probe = Unmanaged<ToneProbe>.fromOpaque(MTAudioProcessingTapGetStorage(tap)).takeUnretainedValue()
                probe.rate = description.pointee.mSampleRate
            },
            unprepare: { _ in },
            process: { tap, count, _, buffers, frames, flags in
                guard MTAudioProcessingTapGetSourceAudio(tap, count, buffers, flags, nil, frames) == noErr,
                      frames.pointee >= 128, let pointer = buffers.pointee.mBuffers.mData else { return }
                let probe = Unmanaged<ToneProbe>.fromOpaque(MTAudioProcessingTapGetStorage(tap)).takeUnretainedValue()
                let stride = Int(buffers.pointee.mBuffers.mNumberChannels)
                let samples = pointer.assumingMemoryBound(to: Float.self)
                var crossings = 0
                for i in 1..<frames.pointee where samples[(i - 1) * stride] <= 0.02 && samples[i * stride] > 0.02 {
                    crossings += 1
                }
                let hz = Int(probe.rate * Double(crossings) / Double(frames.pointee))
                if hz > 0 { probe.frequency.store(hz, ordering: .relaxed) }
            }
        )
        var tap: MTAudioProcessingTap?
        let status = MTAudioProcessingTapCreate(kCFAllocatorDefault, &callbacks,
                                                kMTAudioProcessingTapCreationFlag_PreEffects, &tap)
        XCTAssertEqual(status, noErr)
        parameters.audioTapProcessor = try XCTUnwrap(tap)
        let mix = AVMutableAudioMix()
        mix.inputParameters = [parameters]
        item.audioMix = mix
    }
}

final class BookPlaybackTests: XCTestCase {
    @MainActor
    func testM4B() async throws { try await play("m4b") }

    @MainActor
    func testAACInM4A() async throws { try await play("m4a") }

    @MainActor
    func testMP3() async throws { try await play("mp3") }

    @MainActor
    private func play(_ format: String) async throws {
        let recording = try BookTones.recording(format)
        let server = RecordingServer()
        server.format = format
        server.length = recording.count
        let interrupted = Atomic<Bool>(false)
        let delivered = Atomic<Int>(0)
        let renewed = expectation(description: "One shared audio renewal")
        renewed.assertForOverFulfill = true
        server.renew = {
            renewed.fulfill()
            return (200, Data(#"{"user":{"accessToken":"NEW","refreshToken":"ROTATED"}}"#.utf8))
        }
        server.respond = { call in
            if call.request.value(forHTTPHeaderField: "Authorization") == "Bearer PRIVATE" {
                call.reply(401, [:], Data())
                return
            }
            XCTAssertEqual(call.request.value(forHTTPHeaderField: "Authorization"), "Bearer NEW")
            let header = call.request.value(forHTTPHeaderField: "Range") ?? ""
            let bounds = header.dropFirst(6).split(separator: "-").compactMap { Int($0) }
            guard bounds.count == 2, bounds[0] >= 0, bounds[1] < recording.count,
                  bounds[0] <= bounds[1], bounds[1] - bounds[0] < 256 * 1024 else {
                return XCTFail("Unbounded or invalid audio request")
            }
            let range = bounds[0]..<(bounds[1] + 1)
            // Never make the intervening audio available. A sequential download cannot pass.
            if range.overlaps((recording.count * 2 / 5)..<(recording.count * 3 / 5)) { return }
            let cut = range.count > 1 && !interrupted.exchange(true, ordering: .relaxed)
            let bytes = recording.subdata(in: cut ? range.lowerBound..<(range.lowerBound + 1) : range)
            delivered.wrappingAdd(bytes.count, ordering: .relaxed)
            call.reply(206, ["Content-Range": "bytes \(bounds[0])-\(bounds[1])/\(recording.count)",
                             "Content-Length": String(range.count)], bytes, interrupted: cut)
        }
        let (app, id) = try await server.connect()
        let source = PlaybackEngineSource(book: try await app.stream(id: id, owner: "first"))
        let player = AVQueuePlayer()
        let engine = AVQueuePlaybackEngine(player: player)
        defer { engine.unload() }
        let obsolete = RecordingServer()
        let started = expectation(description: "Outgoing book loading")
        let cancelled = expectation(description: "Outgoing HTTP cancelled")
        cancelled.assertForOverFulfill = false
        started.assertForOverFulfill = false
        obsolete.respond = { call in
            call.onStop = { cancelled.fulfill() }
            started.fulfill()
        }
        let (previous, oldID) = try await obsolete.connect()
        let old = PlaybackEngineSource(book: try await previous.stream(id: oldID, owner: "first"))
        engine.load(source: old, at: 0, generation: 0)
        await fulfillment(of: [started], timeout: 5)
        let ready = expectation(description: "Ready from partial content")
        engine.callbacks.onReady = { _, _, _ in ready.fulfill() }
        engine.callbacks.onFailed = { _, _, _ in XCTFail("Book failed") }
        engine.load(source: source, at: 0, generation: 1)
        await fulfillment(of: [ready, cancelled, renewed], timeout: 10)
        // A failed readiness wait already records a test failure. Avoid a second
        // asset load (and a misleading cancellation error) on an unready item.
        guard engine.isReady else { return XCTFail("Book did not become ready") }
        XCTAssertTrue(interrupted.load(ordering: .relaxed))
        let probe = ToneProbe()
        try await probe.attach(to: XCTUnwrap(player.currentItem))
        for target in [0.0, 578.0, 5.0] {
            if target > 0 {
                let superseded = expectation(description: "Obsolete seek discarded")
                engine.seek(to: 300) { success in
                    XCTAssertFalse(success)
                    superseded.fulfill()
                }
                let sought = expectation(description: "Seek to \(target)")
                engine.seek(to: target) { success in
                    XCTAssertTrue(success)
                    sought.fulfill()
                }
                await fulfillment(of: [superseded, sought], timeout: 8)
                XCTAssertEqual(engine.currentTime, target, accuracy: 2)
            }
            probe.frequency.store(0, ordering: .relaxed)
            engine.play(atRate: 1)
            let expected = target > 480 ? 1320 : 330
            var matched = false
            for _ in 0..<160 {
                if abs(probe.frequency.load(ordering: .relaxed) - expected) < 140 {
                    matched = true
                    break
                }
                try await Task.sleep(for: .milliseconds(50))
            }
            engine.pause()
            XCTAssertTrue(matched, "Expected \(expected) Hz at \(target) s")
            if target == 0 { XCTAssertLessThan(delivered.load(ordering: .relaxed), recording.count) }
        }
    }
}

extension BookPlaybackTests {
    @MainActor
    func testFailuresPreservePlaceAndKeepThePlaybackLogPrivate() async throws {
        for (problem, word) in [(BookStreamError.reconnect, "authorization"), (.range, "range"),
                                (.network, "network"), (.decoding, "decoding")] {
            let server = RecordingServer()
            server.length = 32768
            let rejected = problem == .range ? expectation(description: "Whole-file transfer cancelled") : nil
            rejected?.assertForOverFulfill = false
            server.renew = { (401, Data("PRIVATE".utf8)) }
            server.respond = { call in
                switch problem {
                case .reconnect: call.reply(401, [:], Data())
                case .range:
                    // Give URLSession enough to identify the response, then withhold the rest.
                    // A reader that waits for the whole file cannot report this failure.
                    call.onStop = { rejected?.fulfill() }
                    let whole = HTTPURLResponse(url: call.request.url!, statusCode: 200, httpVersion: nil,
                                                headerFields: ["Content-Type": "audio/mp4", "Content-Length": "32768"])!
                    call.client?.urlProtocol(call, didReceive: whole, cacheStoragePolicy: .notAllowed)
                    call.client?.urlProtocol(call, didLoad: Data(repeating: 0, count: 4096))
                case .network: call.reply(503, [:], Data("PRIVATE".utf8))
                default:
                    let bounds = (call.request.value(forHTTPHeaderField: "Range") ?? "").dropFirst(6)
                    let offsets = bounds.split(separator: "-").compactMap { Int($0) }
                    guard offsets.count == 2 else { return XCTFail("Expected byte range") }
                    let size = offsets[1] - offsets[0] + 1
                    call.reply(206, ["Content-Range": "bytes \(bounds)/32768", "Content-Length": String(size)],
                               Data(repeating: 0, count: size))
                }
            }
            let (app, id) = try await server.connect()
            let engine = AVQueuePlaybackEngine()
            defer { engine.unload() }
            var log = [String]()
            let failed = expectation(description: word)
            engine.callbacks.onLog = { event, _, details in log.append("\(event)" + details.text) }
            engine.callbacks.onReady = { _, _, _ in XCTFail("Failed book became ready") }
            engine.callbacks.onFailed = { generation, error, _ in
                XCTAssertEqual(generation, 9)
                XCTAssertEqual(error as? BookStreamError, problem)
                failed.fulfill()
            }
            engine.load(source: PlaybackEngineSource(book: try await app.stream(id: id, owner: "first")), at: 42, generation: 9)
            await fulfillment(of: [failed, rejected].compactMap { $0 }, timeout: 10)
            engine.play(atRate: 1)
            XCTAssertFalse(engine.isRateNonZero)
            XCTAssertEqual(engine.currentTime, 42)
            XCTAssertTrue(log.contains("book playback failed why=" + word))
            XCTAssertFalse(log.joined().contains("PRIVATE"))
            XCTAssertFalse(log.joined().contains(server.host))
        }
    }
}
