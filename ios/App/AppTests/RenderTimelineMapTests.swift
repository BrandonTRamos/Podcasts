import XCTest

final class RenderTimelineMapTests: XCTestCase {
    func testLinearInterpolationAcrossMultipleTrimmedCutsHasZeroDrift() {
        var map = RenderTimelineMap()
        let sr: Double = 48_000

        // Segment 1: render [0.0, 1.0) <-> media [0.0, 1.0)
        map.append(renderStartFrame: 0, frameCount: 48_000, mediaStartFrame: 0, sampleRate: sr)
        // Cut 1 removes 2.5 s of silence: render [1.0, 2.0) <-> media [3.5, 4.5)
        map.append(renderStartFrame: 48_000, frameCount: 48_000, mediaStartFrame: 48_000 * 3 + 24_000, sampleRate: sr)
        // Cut 2 removes 10.0 s of silence: render [2.0, 3.5) <-> media [14.5, 16.0)
        map.append(renderStartFrame: 96_000, frameCount: 72_000, mediaStartFrame: 48_000 * 14 + 24_000, sampleRate: sr)

        XCTAssertEqual(map.count, 3)
        XCTAssertEqual(try XCTUnwrap(map.mediaTime(forRenderTime: 0.0)), 0.0, accuracy: 1e-9)
        XCTAssertEqual(try XCTUnwrap(map.mediaTime(forRenderTime: 0.5)), 0.5, accuracy: 1e-9)
        XCTAssertEqual(try XCTUnwrap(map.mediaTime(forRenderTime: 1.0)), 3.5, accuracy: 1e-9)
        XCTAssertEqual(try XCTUnwrap(map.mediaTime(forRenderTime: 1.25)), 3.75, accuracy: 1e-9)
        XCTAssertEqual(try XCTUnwrap(map.mediaTime(forRenderTime: 2.0)), 14.5, accuracy: 1e-9)
        XCTAssertEqual(try XCTUnwrap(map.mediaTime(forRenderTime: 3.5)), 16.0, accuracy: 1e-9)
    }

    func testContiguousChunksCoalesceWithoutDrift() {
        var map = RenderTimelineMap()
        let sr: Double = 48_000
        for i in 0..<100 {
            let start = Int64(i * 4096)
            map.append(renderStartFrame: start, frameCount: 4096, mediaStartFrame: 480_000 + start, sampleRate: sr)
        }
        XCTAssertEqual(map.count, 1, "Contiguous un-cut chunks should coalesce into one compact entry")
        let midpointRender = Double(50 * 4096) / sr
        XCTAssertEqual(
            try XCTUnwrap(map.mediaTime(forRenderTime: midpointRender)),
            10.0 + midpointRender,
            accuracy: 1e-9
        )
    }

    func testNeverReturnsNegativeNaNOrBackwardsJumpsDuringMonotonicPlayback() {
        var map = RenderTimelineMap()
        map.append(renderStart: 0.0, renderEnd: 2.0, mediaStart: 5.0, mediaEnd: 7.0)
        map.append(renderStart: 2.0, renderEnd: 4.0, mediaStart: 12.0, mediaEnd: 14.0)

        XCTAssertNil(map.mediaTime(forRenderTime: .nan))
        XCTAssertNil(map.mediaTime(forRenderTime: .infinity))
        XCTAssertEqual(try XCTUnwrap(map.mediaTime(forRenderTime: -5.0)), 5.0, accuracy: 1e-9)

        XCTAssertEqual(try XCTUnwrap(map.monotonicMediaTime(forRenderTime: 2.5)), 12.5, accuracy: 1e-9)
        // Small backwards render jitter must not jump reported media time backwards.
        XCTAssertEqual(try XCTUnwrap(map.monotonicMediaTime(forRenderTime: 2.48)), 12.5, accuracy: 1e-9)
        // Pure lookup still resolves historical flush timestamps accurately without mutating monotonic state.
        XCTAssertEqual(try XCTUnwrap(map.mediaTime(forRenderTime: 1.5)), 6.5, accuracy: 1e-9)
        // Subsequent forward monotonic query advances normally.
        XCTAssertEqual(try XCTUnwrap(map.monotonicMediaTime(forRenderTime: 3.0)), 13.0, accuracy: 1e-9)
    }

    func testPruneDropsOldEntriesWhileKeepingSafetyMarginAndAtLeastOneEntry() {
        var map = RenderTimelineMap()
        for i in 0..<20 {
            let rStart = Double(i)
            let mStart = Double(i * 3) // simulated 2 s silence cut every second
            map.append(renderStart: rStart, renderEnd: rStart + 1.0, mediaStart: mStart, mediaEnd: mStart + 1.0)
        }
        XCTAssertEqual(map.count, 20)

        map.prune(beforeRenderTime: 15.0, keepMarginSeconds: 5.0)
        // Entries with renderEnd < 10.0 (indices 0..<9, i.e. 0..1 through 8..9) are pruned; 9..10 (renderEnd=10.0) stays.
        XCTAssertEqual(map.count, 11)
        XCTAssertEqual(try XCTUnwrap(map.mediaTime(forRenderTime: 12.5)), 36.5, accuracy: 1e-9)

        // Pruning far past the end still keeps the last entry.
        map.prune(beforeRenderTime: 100.0, keepMarginSeconds: 5.0)
        XCTAssertEqual(map.count, 1)
        XCTAssertEqual(try XCTUnwrap(map.mediaTime(forRenderTime: 19.5)), 57.5, accuracy: 1e-9)
    }

    func testClearResetsEntriesAndMonotonicStateForSeekingBackward() {
        var map = RenderTimelineMap()
        map.append(renderStart: 0.0, renderEnd: 5.0, mediaStart: 100.0, mediaEnd: 105.0)
        XCTAssertEqual(try XCTUnwrap(map.monotonicMediaTime(forRenderTime: 4.0)), 104.0, accuracy: 1e-9)

        map.clear()
        XCTAssertTrue(map.isEmpty)
        XCTAssertNil(map.mediaTime(forRenderTime: 0.0))

        // After seeking backwards to 10.0 s, monotonic tracking starts fresh from 10.0 s.
        map.append(renderStart: 0.0, renderEnd: 5.0, mediaStart: 10.0, mediaEnd: 15.0)
        XCTAssertEqual(try XCTUnwrap(map.monotonicMediaTime(forRenderTime: 1.0)), 11.0, accuracy: 1e-9)
    }
}
