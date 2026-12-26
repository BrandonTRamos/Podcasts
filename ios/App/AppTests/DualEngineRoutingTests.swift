import AVFoundation
import XCTest

@MainActor
final class DualEngineRoutingTests: XCTestCase {
    private let noon = Date(timeIntervalSince1970: 1_794_657_600)
    private let streamURL = URL(string: "https://cdn.example.com/private-token-xyz/episode-1.mp3")!
    private let hlsURL = URL(string: "https://cdn.example.com/secret-key/stream/master.m3u8?token=abc")!
    private let copyURL = URL(fileURLWithPath: "/tmp/downloads/episode-1.mp3")
    private let nextStreamURL = URL(string: "https://cdn.example.com/private-token-xyz/episode-2.m4a")!

    // MARK: - Rendered recordings

    private var edited: PreparedManifest {
        PreparedManifest(version: 2, recordingId: "edited", digest: String(repeating: "a", count: 64),
                         objectVersion: "one", size: 100, format: "MP3", durationSeconds: 90,
                         analysisVersion: "astra-6.3-v7", intervals: [],
                         timeline: .init(sourceDurationSeconds: 160, removed: [
                            .init(start: 0, end: 10), .init(start: 40, end: 60),
                            .init(start: 95, end: 105), .init(start: 130, end: 160)
                         ]))
    }

    func testTimelineIsBoundToTheEditedFileAndLegacyReceiptsStayUnchanged() throws {
        let encoder = JSONEncoder()
        let decoder = JSONDecoder()
        let bytes = try encoder.encode(edited)
        XCTAssertEqual(try decoder.decode(PreparedManifest.self, from: bytes), edited)
        XCTAssertTrue(edited.valid)
        var fields = try XCTUnwrap(JSONSerialization.jsonObject(with: bytes) as? [String: Any])
        func manifest() throws -> PreparedManifest {
            try decoder.decode(PreparedManifest.self, from: JSONSerialization.data(withJSONObject: fields))
        }
        fields["intervals"] = [["start": 1, "end": 2]]
        XCTAssertFalse(try manifest().valid, "An edited recording cannot carry automatic skips")
        fields["version"] = 1
        XCTAssertFalse(try manifest().valid, "A legacy recording cannot have a second clock")
        fields["timeline"] = nil
        let legacy = try manifest()
        XCTAssertTrue(legacy.valid)
        let receipt = try XCTUnwrap(JSONSerialization.jsonObject(with: encoder.encode(legacy)) as? [String: Any])
        XCTAssertNil(receipt["timeline"])
        fields["version"] = 2
        fields["intervals"] = []
        XCTAssertFalse(try manifest().valid)
        fields["timeline"] = ["sourceDurationSeconds": 100, "removed": [
            ["start": 0, "end": 5], ["start": 4, "end": 9]
        ]]
        XCTAssertFalse(try manifest().valid)
        fields["timeline"] = ["sourceDurationSeconds": 100, "removed": [["start": 91, "end": 101]]]
        XCTAssertFalse(try manifest().valid)
        fields["timeline"] = ["sourceDurationSeconds": 90.002, "removed": []]
        XCTAssertFalse(try manifest().valid)
        fields["timeline"] = ["sourceDurationSeconds": 90, "removed": []]
        XCTAssertTrue(try manifest().valid)
    }

    func testEditedStreamMapsLoadsSeeksChaptersAndAudibleSkipsAcrossEveryCut() {
        let standard = FakePlaybackEngine(kind: .standard)
        let coordinator = DualEngineCoordinator(standardEngine: standard, customEngineAvailability: { _ in .supported })
        let grant = PreparedGrant(manifest: edited, url: streamURL, expiresAt: Date().timeIntervalSince1970 + 60)
        let stream = PreparedStream(grant: grant, send: { _ in throw URLError(.cancelled) }, renew: { _ in grant })
        let source = PlaybackEngineSource(prepared: stream)
        let effects = PlaybackEngineEffects(automaticAdSkipping: true)
        XCTAssertFalse(effects.skipsAds(in: source))
        coordinator.setAudioEffects(effects)
        let loaded = coordinator.load(source: source, at: 50)
        XCTAssertEqual(loaded.engine, .standard)
        XCTAssertEqual(standard.loadedPositions, [30])
        XCTAssertEqual(coordinator.currentTime, 60)
        XCTAssertEqual(coordinator.duration, 160)
        XCTAssertEqual(coordinator.editedDuration, 90)
        XCTAssertEqual(coordinator.normalizedPosition(45), 60)
        XCTAssertEqual(coordinator.normalizedPosition(0), 10)
        XCTAssertEqual(coordinator.sourceTime(forEdited: 65), 105)
        XCTAssertEqual(coordinator.skipping(15, from: 35), 70)
        XCTAssertEqual(coordinator.skipping(-15, from: 70), 35)
        XCTAssertEqual(coordinator.skipping(-90, from: 160), 10)
        for (original, media, expected) in [(0.0, 0.0, 10.0), (39, 29, 39), (40, 30, 60), (60, 30, 60),
                                             (97, 65, 105), (110, 70, 110), (130, 90, 160), (160, 90, 160)] {
            coordinator.seek(to: original) { XCTAssertTrue($0) }
            XCTAssertEqual(standard.currentTime, media)
            XCTAssertEqual(coordinator.currentTime, expected)
        }
        var ready: PlaybackEngineReadyInfo?
        var duration: Double?
        var position: Double?
        coordinator.callbacks.onReady = { _, info, _ in ready = info }
        coordinator.callbacks.onDurationChanged = { _, value in duration = value }
        coordinator.callbacks.onPeriodicPosition = { _, value in position = value }
        standard.callbacks.onReady?(loaded.generation, .init(canPlaySlowForward: false, isPositionedAtStart: true), noon)
        standard.callbacks.onDurationChanged?(loaded.generation, 90.018)
        standard.callbacks.onPeriodicPosition?(loaded.generation, 66)
        XCTAssertEqual(ready, .init(duration: 160, canPlaySlowForward: false, isPositionedAtStart: true))
        XCTAssertEqual(duration, 160)
        XCTAssertEqual(position, 106)
        coordinator.prepareForReplacement()
        XCTAssertEqual(coordinator.normalizedPosition(45), 45, "The next episode is still resolving")
        XCTAssertEqual(coordinator.skipping(-15, from: 70), 55)
    }

    func testNewGrantsHonorAPreferenceChangeDuringLookupButPinnedDownloadsStillRenew() async {
        let access = PreparedAccess()
        let grant = PreparedGrant(manifest: edited, url: streamURL, expiresAt: Date().timeIntervalSince1970 + 60)
        var requests: [PreparedManifest?] = []
        access.lookup = { [weak access] _, pin in
            requests.append(pin)
            access?.preferEdited = false
            return grant
        }
        let inFlight = await access.open("episode")
        XCTAssertNil(inFlight)
        let disabled = await access.grant(for: "episode", pin: nil)
        XCTAssertNil(disabled)
        let retry = await access.grant(for: "episode", pin: edited)
        XCTAssertEqual(retry?.manifest, edited)
        XCTAssertEqual(requests, [nil, edited])
    }

    func testEditedDownloadMapsPrefetchSmartSpeedFallbackAndResetOnlyOnce() throws {
        let standard = FakePlaybackEngine(kind: .standard)
        let custom = FakePlaybackEngine(kind: .sampleBuffer)
        let coordinator = DualEngineCoordinator(standardEngine: standard, makeCustomEngine: { custom },
                                                customEngineAvailability: { _ in .supported })
        let original = PlaybackEngineSource(url: streamURL, isCopy: false)
        let copy = PlaybackEngineSource(url: copyURL, isCopy: true, manifest: edited)
        coordinator.load(source: original, at: 23)
        XCTAssertTrue(coordinator.prefetchNext(source: copy, at: 110, token: 1))
        XCTAssertEqual(coordinator.currentTime, 23)
        let promotion = try XCTUnwrap(coordinator.promotePrefetchedNext(token: 1, source: copy, at: 110))
        XCTAssertEqual(promotion.promoted.readyInfo?.duration, 160)
        XCTAssertEqual(standard.currentTime, 70)
        XCTAssertEqual(coordinator.currentTime, 110)
        var positions: [Double] = []
        coordinator.onEngineSwitched = { event, _ in positions.append(event.position) }
        coordinator.setAudioEffects(.init(voiceBoost: true, smartSpeed: true, automaticAdSkipping: true))
        XCTAssertEqual(custom.loadedPositions, [70])
        XCTAssertEqual(coordinator.currentTime, 110)
        custom.currentTime = 72
        custom.callbacks.onFallbackToStandard?(coordinator.currentGeneration, .decoderFailure, noon)
        XCTAssertEqual(positions, [110, 112])
        XCTAssertEqual(standard.currentTime, 72)
        XCTAssertEqual(coordinator.currentTime, 112)
        coordinator.resetAfterMediaServicesReset()
        XCTAssertNil(coordinator.editedDuration)
        coordinator.load(source: copy, at: 112)
        XCTAssertEqual(custom.currentTime, 72)
        coordinator.swapSource(to: original)
        XCTAssertEqual(custom.currentTime, 112)
        XCTAssertEqual(coordinator.currentTime, 112)
    }

    // MARK: - Routing policy & HLS URL detection

    func testPolicySelectsStandardWhenSmartSpeedIsOff() {
        let source = PlaybackEngineSource(url: streamURL, isCopy: false)
        let decision = DualEngineRoutingPolicy.decide(
            effects: PlaybackEngineEffects(voiceBoost: true, smartSpeed: false),
            source: source,
            availability: .supported,
            fallbackLockedForLoad: false
        )
        XCTAssertEqual(decision.engine, .standard)
        XCTAssertNil(decision.fallbackReason)
        XCTAssertFalse(decision.locksFallback)
    }

    func testPolicySelectsSampleBufferWhenSmartSpeedIsOnAndSupported() {
        let source = PlaybackEngineSource(url: streamURL, isCopy: false)
        let decision = DualEngineRoutingPolicy.decide(
            effects: PlaybackEngineEffects(voiceBoost: false, smartSpeed: true),
            source: source,
            availability: .supported,
            fallbackLockedForLoad: false
        )
        XCTAssertEqual(decision.engine, .sampleBuffer)
        XCTAssertNil(decision.fallbackReason)
        XCTAssertFalse(decision.locksFallback)
    }

    func testPolicyFallsBackAndLocksWhenSourceIsUnsupported() {
        let source = PlaybackEngineSource(url: hlsURL, isCopy: false)
        let decision = DualEngineRoutingPolicy.decide(
            effects: PlaybackEngineEffects(voiceBoost: false, smartSpeed: true),
            source: source,
            availability: .unsupported(.hlsStream),
            fallbackLockedForLoad: false
        )
        XCTAssertEqual(decision.engine, .standard)
        XCTAssertEqual(decision.fallbackReason, .hlsStream)
        XCTAssertTrue(decision.locksFallback)
    }

    func testPolicyStaysOnStandardSilentlyWhenFallbackAlreadyLocked() {
        let source = PlaybackEngineSource(url: streamURL, isCopy: false)
        let decision = DualEngineRoutingPolicy.decide(
            effects: PlaybackEngineEffects(voiceBoost: false, smartSpeed: true),
            source: source,
            availability: .supported,
            fallbackLockedForLoad: true
        )
        XCTAssertEqual(decision.engine, .standard)
        XCTAssertNil(decision.fallbackReason)
        XCTAssertFalse(decision.locksFallback)
    }

    func testHLSURLDetection() {
        XCTAssertTrue(PlaybackEngineSupport.isHLSURL(hlsURL))
        XCTAssertTrue(PlaybackEngineSupport.isHLSURL(URL(string: "https://example.com/LIVE/PLAYLIST.M3U8")!))
        XCTAssertTrue(PlaybackEngineSupport.isHLSURL(URL(string: "https://example.com/playlist.m3u")!))
        XCTAssertFalse(PlaybackEngineSupport.isHLSURL(streamURL))
        XCTAssertFalse(PlaybackEngineSupport.isHLSURL(nextStreamURL))
        XCTAssertFalse(PlaybackEngineSupport.isHLSURL(copyURL))
    }

    // MARK: - Coordinator: initial engine selection

    func testDefaultSelectsStandardEngineWithoutInstantiatingCustomEngineWhenSmartSpeedIsOff() {
        let standard = FakePlaybackEngine(kind: .standard)
        var customCreated = 0
        let coordinator = DualEngineCoordinator(
            standardEngine: standard,
            makeCustomEngine: {
                customCreated += 1
                return FakePlaybackEngine(kind: .sampleBuffer)
            },
            customEngineAvailability: { _ in .supported }
        )

        let source = PlaybackEngineSource(url: streamURL, isCopy: false)
        let result = coordinator.load(source: source, at: 30, atDate: noon)

        XCTAssertEqual(result.engine, .standard)
        XCTAssertNil(result.fallbackReason)
        XCTAssertEqual(coordinator.activeKind, .standard)
        XCTAssertEqual(customCreated, 0)
        XCTAssertEqual(standard.loadedSources, [source])
        XCTAssertEqual(standard.loadedPositions, [30])
    }

    func testSelectsCustomEngineWhenSmartSpeedIsOnAndSupported() {
        let standard = FakePlaybackEngine(kind: .standard)
        let custom = FakePlaybackEngine(kind: .sampleBuffer)
        var customCreated = 0
        let coordinator = DualEngineCoordinator(
            standardEngine: standard,
            makeCustomEngine: {
                customCreated += 1
                return custom
            },
            customEngineAvailability: { _ in .supported }
        )

        coordinator.setBaseSpeed(1.5)
        _ = coordinator.setAudioEffects(PlaybackEngineEffects(voiceBoost: true, smartSpeed: true), atDate: noon)
        let source = PlaybackEngineSource(url: streamURL, isCopy: false)
        let result = coordinator.load(source: source, at: 120.5, atDate: noon)

        XCTAssertEqual(result.engine, .sampleBuffer)
        XCTAssertNil(result.fallbackReason)
        XCTAssertEqual(coordinator.activeKind, .sampleBuffer)
        XCTAssertEqual(customCreated, 1)
        XCTAssertTrue(standard.loadedSources.isEmpty)
        XCTAssertEqual(custom.loadedSources, [source])
        XCTAssertEqual(custom.loadedPositions, [120.5])
        XCTAssertEqual(custom.lastBaseSpeed, 1.5)
        XCTAssertEqual(custom.lastEffects, PlaybackEngineEffects(voiceBoost: true, smartSpeed: true))
    }

    // MARK: - Coordinator: mid-episode live Smart Speed toggles

    func testLiveSmartSpeedToggleOnWhilePlayingHandsOffAtExactPositionPreservingPlayingIntent() {
        let standard = FakePlaybackEngine(kind: .standard)
        let custom = FakePlaybackEngine(kind: .sampleBuffer)
        let coordinator = DualEngineCoordinator(
            standardEngine: standard,
            makeCustomEngine: { custom },
            customEngineAvailability: { _ in .supported }
        )

        var switches: [PlaybackEngineHandoff] = []
        var summaries: [PlaybackEngineStretchSummary] = []
        coordinator.onEngineSwitched = { handoff, _ in switches.append(handoff) }
        coordinator.callbacks.onStretchSummary = { summary, _ in summaries.append(summary) }

        let source = PlaybackEngineSource(url: streamURL, isCopy: false)
        coordinator.setBaseSpeed(1.25)
        let firstLoad = coordinator.load(source: source, at: 10, atDate: noon)
        coordinator.play(atRate: 1.25)
        standard.currentTime = 247.625
        standard.pendingStretchSummary = PlaybackEngineStretchSummary(
            engine: .standard, trimmedSeconds: 0, cuts: 0
        )

        let update = coordinator.setAudioEffects(
            PlaybackEngineEffects(voiceBoost: false, smartSpeed: true),
            at: 247.625,
            isWanted: true,
            atDate: noon.addingTimeInterval(200)
        )

        guard case .handedOff(let handoff) = update else {
            return XCTFail("Expected engine handoff, got \(update)")
        }
        XCTAssertEqual(handoff.from, .standard)
        XCTAssertEqual(handoff.to, .sampleBuffer)
        XCTAssertEqual(handoff.position, 247.625)
        XCTAssertTrue(handoff.resumePlayback)
        XCTAssertNil(handoff.fallbackReason)
        XCTAssertGreaterThan(handoff.generation, firstLoad.generation)

        XCTAssertEqual(switches, [handoff])
        XCTAssertEqual(summaries.count, 1)
        XCTAssertEqual(standard.pauseCount, 1)
        XCTAssertEqual(standard.unloadCount, 1)
        XCTAssertEqual(coordinator.activeKind, .sampleBuffer)
        XCTAssertEqual(custom.loadedSources, [source])
        XCTAssertEqual(custom.loadedPositions, [247.625])
        XCTAssertEqual(custom.lastBaseSpeed, 1.25)
        XCTAssertEqual(custom.lastEffects, PlaybackEngineEffects(voiceBoost: false, smartSpeed: true))
    }

    func testLiveSmartSpeedToggleOffWhilePlayingHandsOffBackToStandardAtExactPosition() {
        let standard = FakePlaybackEngine(kind: .standard)
        let custom = FakePlaybackEngine(kind: .sampleBuffer)
        let coordinator = DualEngineCoordinator(
            standardEngine: standard,
            makeCustomEngine: { custom },
            customEngineAvailability: { _ in .supported }
        )

        coordinator.setBaseSpeed(1.5)
        _ = coordinator.setAudioEffects(PlaybackEngineEffects(voiceBoost: true, smartSpeed: true), atDate: noon)
        let source = PlaybackEngineSource(url: streamURL, isCopy: false)
        _ = coordinator.load(source: source, at: 0, atDate: noon)
        coordinator.play(atRate: 1.5)
        custom.currentTime = 512.375
        custom.pendingStretchSummary = PlaybackEngineStretchSummary(
            engine: .sampleBuffer, trimmedSeconds: 18.4, cuts: 31
        )

        var summaries: [PlaybackEngineStretchSummary] = []
        coordinator.callbacks.onStretchSummary = { summary, _ in summaries.append(summary) }

        let update = coordinator.setAudioEffects(
            PlaybackEngineEffects(voiceBoost: true, smartSpeed: false),
            at: 512.375,
            isWanted: true,
            atDate: noon.addingTimeInterval(500)
        )

        guard case .handedOff(let handoff) = update else {
            return XCTFail("Expected engine handoff, got \(update)")
        }
        XCTAssertEqual(handoff.from, .sampleBuffer)
        XCTAssertEqual(handoff.to, .standard)
        XCTAssertEqual(handoff.position, 512.375)
        XCTAssertTrue(handoff.resumePlayback)
        XCTAssertEqual(custom.pauseCount, 1)
        XCTAssertEqual(custom.unloadCount, 1)
        XCTAssertEqual(standard.loadedSources, [source])
        XCTAssertEqual(standard.loadedPositions, [512.375])
        XCTAssertEqual(standard.lastBaseSpeed, 1.5)
        XCTAssertEqual(standard.lastEffects, PlaybackEngineEffects(voiceBoost: true, smartSpeed: false))
        XCTAssertEqual(summaries.count, 1)
        XCTAssertEqual(summaries.first?.trimmedSeconds, 18.4)
        XCTAssertEqual(summaries.first?.cuts, 31)
    }

    func testLiveSmartSpeedToggleWhilePausedNeverStartsPlayback() {
        let standard = FakePlaybackEngine(kind: .standard)
        let custom = FakePlaybackEngine(kind: .sampleBuffer)
        let coordinator = DualEngineCoordinator(
            standardEngine: standard,
            makeCustomEngine: { custom },
            customEngineAvailability: { _ in .supported }
        )

        let source = PlaybackEngineSource(url: streamURL, isCopy: false)
        _ = coordinator.load(source: source, at: 88.25, atDate: noon)
        standard.currentTime = 88.25

        // Toggle Smart Speed ON while paused
        let turnOn = coordinator.setAudioEffects(
            PlaybackEngineEffects(voiceBoost: false, smartSpeed: true),
            at: 88.25,
            isWanted: false,
            atDate: noon.addingTimeInterval(5)
        )
        guard case .handedOff(let onHandoff) = turnOn else {
            return XCTFail("Expected handoff when turning Smart Speed on")
        }
        XCTAssertEqual(onHandoff.to, .sampleBuffer)
        XCTAssertEqual(onHandoff.position, 88.25)
        XCTAssertFalse(onHandoff.resumePlayback)
        XCTAssertEqual(custom.playCount, 0)
        XCTAssertFalse(coordinator.isPlaybackIntended)

        // Toggle Smart Speed OFF while still paused
        custom.currentTime = 88.25
        let turnOff = coordinator.setAudioEffects(
            PlaybackEngineEffects(voiceBoost: false, smartSpeed: false),
            at: 88.25,
            isWanted: false,
            atDate: noon.addingTimeInterval(10)
        )
        guard case .handedOff(let offHandoff) = turnOff else {
            return XCTFail("Expected handoff when turning Smart Speed off")
        }
        XCTAssertEqual(offHandoff.to, .standard)
        XCTAssertEqual(offHandoff.position, 88.25)
        XCTAssertFalse(offHandoff.resumePlayback)
        XCTAssertEqual(standard.playCount, 0)
        XCTAssertEqual(custom.playCount, 0)
        XCTAssertFalse(coordinator.isPlaybackIntended)
    }

    // MARK: - Coordinator: Voice Boost toggles without switching engines

    func testTogglingVoiceBoostDoesNotSwitchEngines() {
        let standard = FakePlaybackEngine(kind: .standard)
        let custom = FakePlaybackEngine(kind: .sampleBuffer)
        let coordinator = DualEngineCoordinator(
            standardEngine: standard,
            makeCustomEngine: { custom },
            customEngineAvailability: { _ in .supported }
        )

        var switched = false
        coordinator.onEngineSwitched = { _, _ in switched = true }

        let source = PlaybackEngineSource(url: streamURL, isCopy: false)
        // Start with Smart Speed on -> custom engine
        _ = coordinator.setAudioEffects(PlaybackEngineEffects(voiceBoost: false, smartSpeed: true), atDate: noon)
        let loaded = coordinator.load(source: source, at: 45, atDate: noon)
        coordinator.play(atRate: 1.0)

        let boostOn = coordinator.setAudioEffects(
            PlaybackEngineEffects(voiceBoost: true, smartSpeed: true),
            at: 50,
            isWanted: true,
            atDate: noon.addingTimeInterval(5)
        )
        XCTAssertEqual(boostOn, .updatedInPlace(engine: .sampleBuffer))
        XCTAssertFalse(switched)
        XCTAssertEqual(coordinator.currentGeneration, loaded.generation)
        XCTAssertEqual(custom.unloadCount, 0)
        XCTAssertEqual(custom.lastEffects, PlaybackEngineEffects(voiceBoost: true, smartSpeed: true))

        let boostOff = coordinator.setAudioEffects(
            PlaybackEngineEffects(voiceBoost: false, smartSpeed: true),
            at: 55,
            isWanted: true,
            atDate: noon.addingTimeInterval(10)
        )
        XCTAssertEqual(boostOff, .updatedInPlace(engine: .sampleBuffer))
        XCTAssertFalse(switched)
        XCTAssertEqual(coordinator.currentGeneration, loaded.generation)
        XCTAssertEqual(custom.unloadCount, 0)
        XCTAssertEqual(custom.lastEffects, PlaybackEngineEffects(voiceBoost: false, smartSpeed: true))
        XCTAssertTrue(standard.loadedSources.isEmpty)
    }

    func testTogglingVoiceBoostOnStandardEngineDoesNotSwitchOrInstantiateCustomEngine() {
        let standard = FakePlaybackEngine(kind: .standard)
        var customCreated = 0
        let coordinator = DualEngineCoordinator(
            standardEngine: standard,
            makeCustomEngine: {
                customCreated += 1
                return FakePlaybackEngine(kind: .sampleBuffer)
            },
            customEngineAvailability: { _ in .supported }
        )

        let source = PlaybackEngineSource(url: streamURL, isCopy: false)
        let loaded = coordinator.load(source: source, at: 10, atDate: noon)
        coordinator.play(atRate: 1.0)

        let boostOn = coordinator.setAudioEffects(
            PlaybackEngineEffects(voiceBoost: true, smartSpeed: false),
            at: 20,
            isWanted: true,
            atDate: noon.addingTimeInterval(10)
        )
        XCTAssertEqual(boostOn, .updatedInPlace(engine: .standard))
        XCTAssertEqual(customCreated, 0)
        XCTAssertEqual(coordinator.currentGeneration, loaded.generation)
        XCTAssertEqual(standard.lastEffects, PlaybackEngineEffects(voiceBoost: true, smartSpeed: false))
    }

    func testSmartSpeedOnWithUnavailableCustomEngineStaysOnStandardWithoutFallbackLog() {
        let standard = FakePlaybackEngine(kind: .standard)
        var fallbackLogs: [String] = []
        let coordinator = DualEngineCoordinator(
            standardEngine: standard,
            makeCustomEngine: { nil },
            customEngineAvailability: { _ in .unavailable }
        )
        coordinator.onFallbackLogged = { details, _ in fallbackLogs.append(details.text) }

        let source = PlaybackEngineSource(url: streamURL, isCopy: false)
        _ = coordinator.load(source: source, at: 0, atDate: noon)
        let update = coordinator.setAudioEffects(
            PlaybackEngineEffects(voiceBoost: false, smartSpeed: true),
            at: 10,
            isWanted: true,
            atDate: noon.addingTimeInterval(10)
        )

        XCTAssertEqual(update, .updatedInPlace(engine: .standard))
        XCTAssertEqual(coordinator.activeKind, .standard)
        XCTAssertFalse(coordinator.fallbackLockedForLoad)
        XCTAssertTrue(fallbackLogs.isEmpty)
        XCTAssertEqual(standard.lastEffects, PlaybackEngineEffects(voiceBoost: false, smartSpeed: true))
    }

    // MARK: - Coordinator: one-shot automatic fallback & sanitized logging

    func testAutomaticOneShotFallbackFromCustomEngineLogsSanitizedLineWithoutURLAndLocksLoad() {
        let standard = FakePlaybackEngine(kind: .standard)
        let custom = FakePlaybackEngine(kind: .sampleBuffer)
        let coordinator = DualEngineCoordinator(
            standardEngine: standard,
            makeCustomEngine: { custom },
            customEngineAvailability: { _ in .supported }
        )

        var fallbackLogs: [String] = []
        var switches: [PlaybackEngineHandoff] = []
        coordinator.onFallbackLogged = { details, _ in fallbackLogs.append(details.text) }
        coordinator.onEngineSwitched = { handoff, _ in switches.append(handoff) }

        coordinator.setBaseSpeed(1.4)
        _ = coordinator.setAudioEffects(PlaybackEngineEffects(voiceBoost: true, smartSpeed: true), atDate: noon)
        let source = PlaybackEngineSource(url: streamURL, isCopy: false)
        let loadResult = coordinator.load(source: source, at: 15, atDate: noon)
        coordinator.play(atRate: 1.4)
        custom.currentTime = 15.5

        // Custom engine detects unsupported container and signals fallback
        let fallbackAt = noon.addingTimeInterval(1)
        custom.callbacks.onFallbackToStandard?(loadResult.generation, .unsupportedFormat, fallbackAt)

        XCTAssertEqual(coordinator.activeKind, .standard)
        XCTAssertTrue(coordinator.fallbackLockedForLoad)
        XCTAssertEqual(custom.pauseCount, 1)
        XCTAssertEqual(custom.unloadCount, 1)
        XCTAssertEqual(standard.loadedSources, [source])
        XCTAssertEqual(standard.loadedPositions, [15.5])
        XCTAssertEqual(standard.lastBaseSpeed, 1.4)
        XCTAssertEqual(standard.lastEffects, PlaybackEngineEffects(voiceBoost: true, smartSpeed: true))

        XCTAssertEqual(switches.count, 1)
        XCTAssertEqual(switches.first?.from, .sampleBuffer)
        XCTAssertEqual(switches.first?.to, .standard)
        XCTAssertEqual(switches.first?.position, 15.5)
        XCTAssertEqual(switches.first?.resumePlayback, true)
        XCTAssertEqual(switches.first?.fallbackReason, .unsupportedFormat)

        // Exactly one sanitized log line, with zero URL / host / token leakage
        XCTAssertEqual(fallbackLogs.count, 1)
        XCTAssertEqual(fallbackLogs[0], " reason=unsupported-format from=stream to=standard")
        XCTAssertFalse(fallbackLogs[0].contains("example.com"))
        XCTAssertFalse(fallbackLogs[0].contains("private-token"))
        XCTAssertFalse(fallbackLogs[0].contains("https"))

        // Duplicate fallback signal from custom engine is ignored
        custom.callbacks.onFallbackToStandard?(loadResult.generation, .unsupportedFormat, fallbackAt.addingTimeInterval(1))
        XCTAssertEqual(fallbackLogs.count, 1)
        XCTAssertEqual(switches.count, 1)

        // Retrying the same load keeps standard engine and does not log again
        let retry = coordinator.load(source: source, at: 15.5, resetFallback: false, atDate: fallbackAt.addingTimeInterval(2))
        XCTAssertEqual(retry.engine, .standard)
        XCTAssertNil(retry.fallbackReason)
        XCTAssertEqual(fallbackLogs.count, 1)

        // Toggling Smart Speed off and back on during the same locked load stays on standard engine
        let off = coordinator.setAudioEffects(
            PlaybackEngineEffects(voiceBoost: true, smartSpeed: false),
            at: 20,
            isWanted: true,
            atDate: fallbackAt.addingTimeInterval(3)
        )
        let onAgain = coordinator.setAudioEffects(
            PlaybackEngineEffects(voiceBoost: true, smartSpeed: true),
            at: 21,
            isWanted: true,
            atDate: fallbackAt.addingTimeInterval(4)
        )
        XCTAssertEqual(off, .updatedInPlace(engine: .standard))
        XCTAssertEqual(onAgain, .updatedInPlace(engine: .standard))
        XCTAssertEqual(coordinator.activeKind, .standard)
        XCTAssertEqual(fallbackLogs.count, 1)
    }

    func testUpfrontHLSFallbackSkipsCustomEngineAndLogsSanitizedReasonOnce() {
        let standard = FakePlaybackEngine(kind: .standard)
        var customCreated = 0
        let coordinator = DualEngineCoordinator(
            standardEngine: standard,
            makeCustomEngine: {
                customCreated += 1
                return FakePlaybackEngine(kind: .sampleBuffer)
            },
            customEngineAvailability: { source in
                PlaybackEngineSupport.isHLSURL(source.url) ? .unsupported(.hlsStream) : .supported
            }
        )

        var fallbackLogs: [String] = []
        coordinator.onFallbackLogged = { details, _ in fallbackLogs.append(details.text) }

        _ = coordinator.setAudioEffects(PlaybackEngineEffects(voiceBoost: false, smartSpeed: true), atDate: noon)
        let hlsSource = PlaybackEngineSource(url: hlsURL, isCopy: false)
        let loaded = coordinator.load(source: hlsSource, at: 0, atDate: noon)

        XCTAssertEqual(loaded.engine, .standard)
        XCTAssertEqual(loaded.fallbackReason, .hlsStream)
        XCTAssertTrue(coordinator.fallbackLockedForLoad)
        XCTAssertEqual(customCreated, 0)
        XCTAssertEqual(fallbackLogs, [" reason=hls from=stream to=standard"])
        XCTAssertFalse(fallbackLogs[0].contains("secret-key"))
        XCTAssertFalse(fallbackLogs[0].contains("m3u8"))
    }

    func testFallbackWhilePausedPreservesPausedIntent() {
        let standard = FakePlaybackEngine(kind: .standard)
        let custom = FakePlaybackEngine(kind: .sampleBuffer)
        let coordinator = DualEngineCoordinator(
            standardEngine: standard,
            makeCustomEngine: { custom },
            customEngineAvailability: { _ in .supported }
        )

        var switches: [PlaybackEngineHandoff] = []
        coordinator.onEngineSwitched = { handoff, _ in switches.append(handoff) }

        _ = coordinator.setAudioEffects(PlaybackEngineEffects(voiceBoost: false, smartSpeed: true), atDate: noon)
        let source = PlaybackEngineSource(url: streamURL, isCopy: false)
        let loaded = coordinator.load(source: source, at: 60, atDate: noon)

        custom.callbacks.onFallbackToStandard?(loaded.generation, .hlsStream, noon.addingTimeInterval(1))

        XCTAssertEqual(switches.count, 1)
        XCTAssertEqual(switches.first?.resumePlayback, false)
        XCTAssertEqual(switches.first?.position, 60)
        XCTAssertEqual(standard.playCount, 0)
    }

    // MARK: - Coordinator: stream-to-download swap

    func testStreamToDownloadSwapUnlocksStreamFallbackAndCarriesPositionAndSettings() {
        let standard = FakePlaybackEngine(kind: .standard)
        let custom = FakePlaybackEngine(kind: .sampleBuffer)
        // Simulates Ticket 02 behavior (custom engine supports stored copies only) or stream fallback recovered by local copy
        let coordinator = DualEngineCoordinator(
            standardEngine: standard,
            makeCustomEngine: { custom },
            customEngineAvailability: { source in
                source.isCopy ? .supported : .unsupported(.nonOptimizedContainer)
            }
        )

        coordinator.setBaseSpeed(1.6)
        _ = coordinator.setAudioEffects(PlaybackEngineEffects(voiceBoost: true, smartSpeed: true), atDate: noon)

        let streamSource = PlaybackEngineSource(url: streamURL, isCopy: false)
        _ = coordinator.load(source: streamSource, at: 30, atDate: noon)
        XCTAssertEqual(coordinator.activeKind, .standard)
        XCTAssertTrue(coordinator.fallbackLockedForLoad)

        coordinator.play(atRate: 1.6)
        standard.currentTime = 142.25

        let copySource = PlaybackEngineSource(url: copyURL, isCopy: true)
        let swapped = coordinator.swapSource(to: copySource, at: 142.25, isWanted: true, atDate: noon.addingTimeInterval(100))

        XCTAssertEqual(swapped.engine, .sampleBuffer)
        XCTAssertNil(swapped.fallbackReason)
        XCTAssertFalse(coordinator.fallbackLockedForLoad)
        XCTAssertEqual(coordinator.activeKind, .sampleBuffer)
        XCTAssertTrue(coordinator.isPlaybackIntended)
        XCTAssertEqual(standard.unloadCount, 1)
        XCTAssertEqual(custom.loadedSources, [copySource])
        XCTAssertEqual(custom.loadedPositions, [142.25])
        XCTAssertEqual(custom.lastBaseSpeed, 1.6)
        XCTAssertEqual(custom.lastEffects, PlaybackEngineEffects(voiceBoost: true, smartSpeed: true))
    }

    // MARK: - Coordinator: queue advancement & prefetch promotion

    func testQueueAdvancementCarriesActiveSettingsAndResetsFallbackLock() {
        let standard = FakePlaybackEngine(kind: .standard)
        let custom = FakePlaybackEngine(kind: .sampleBuffer)
        let coordinator = DualEngineCoordinator(
            standardEngine: standard,
            makeCustomEngine: { custom },
            customEngineAvailability: { source in
                PlaybackEngineSupport.isHLSURL(source.url) ? .unsupported(.hlsStream) : .supported
            }
        )

        coordinator.setBaseSpeed(1.75)
        _ = coordinator.setAudioEffects(PlaybackEngineEffects(voiceBoost: true, smartSpeed: true), atDate: noon)

        // Episode 1 is HLS -> falls back to standard and locks fallback
        let ep1 = PlaybackEngineSource(url: hlsURL, isCopy: false)
        let load1 = coordinator.load(source: ep1, at: 0, atDate: noon)
        XCTAssertEqual(load1.engine, .standard)
        XCTAssertTrue(coordinator.fallbackLockedForLoad)

        // Advance queue to Episode 2 (normal M4A stream) -> resets fallback lock and uses custom engine with same settings
        let ep2 = PlaybackEngineSource(url: nextStreamURL, isCopy: false)
        let load2 = coordinator.load(source: ep2, at: 12, resetFallback: true, atDate: noon.addingTimeInterval(600))

        XCTAssertEqual(load2.engine, .sampleBuffer)
        XCTAssertNil(load2.fallbackReason)
        XCTAssertFalse(coordinator.fallbackLockedForLoad)
        XCTAssertEqual(coordinator.activeKind, .sampleBuffer)
        XCTAssertEqual(custom.loadedSources, [ep2])
        XCTAssertEqual(custom.loadedPositions, [12])
        XCTAssertEqual(custom.lastBaseSpeed, 1.75)
        XCTAssertEqual(custom.lastEffects, PlaybackEngineEffects(voiceBoost: true, smartSpeed: true))
    }

    func testPrefetchPromotionSucceedsWhenStayingOnStandardAndSkipsWhenNextRoutesToCustom() {
        let standard = FakePlaybackEngine(kind: .standard)
        let custom = FakePlaybackEngine(kind: .sampleBuffer)
        let coordinator = DualEngineCoordinator(
            standardEngine: standard,
            makeCustomEngine: { custom },
            customEngineAvailability: { _ in .supported }
        )

        // Smart Speed off: prefetch + promote stays on standard
        let ep1 = PlaybackEngineSource(url: streamURL, isCopy: false)
        let ep2 = PlaybackEngineSource(url: nextStreamURL, isCopy: false)
        _ = coordinator.load(source: ep1, at: 0, atDate: noon)
        XCTAssertTrue(coordinator.prefetchNext(source: ep2, at: 5, token: 1))
        let promoted = coordinator.promotePrefetchedNext(token: 1, source: ep2, at: 5, atDate: noon.addingTimeInterval(60))
        XCTAssertNotNil(promoted)
        XCTAssertEqual(coordinator.activeKind, .standard)
        XCTAssertEqual(standard.promotedTokens, [1])

        // If Smart Speed is on while ep1 is HLS-locked on standard, ep2 (non-HLS) routes to custom,
        // so standard prefetch is cleared instead of promoted
        let standard2 = FakePlaybackEngine(kind: .standard)
        let hlsCoordinator = DualEngineCoordinator(
            standardEngine: standard2,
            makeCustomEngine: { custom },
            customEngineAvailability: { source in
                PlaybackEngineSupport.isHLSURL(source.url) ? .unsupported(.hlsStream) : .supported
            }
        )
        _ = hlsCoordinator.setAudioEffects(PlaybackEngineEffects(voiceBoost: false, smartSpeed: true), atDate: noon)
        _ = hlsCoordinator.load(source: PlaybackEngineSource(url: hlsURL, isCopy: false), at: 0, atDate: noon)
        XCTAssertTrue(hlsCoordinator.prefetchNext(source: ep2, at: 0, token: 3))
        let skipped = hlsCoordinator.promotePrefetchedNext(token: 3, source: ep2, at: 0, atDate: noon.addingTimeInterval(60))
        XCTAssertNil(skipped)
        XCTAssertEqual(standard2.clearPrefetchCount, 1)
    }

    // MARK: - Coordinator: stale callback filtering & late ended forwarding

    func testStaleGenerationCallbacksAreIgnoredExceptEndedForLeftHandling() {
        let standard = FakePlaybackEngine(kind: .standard)
        let custom = FakePlaybackEngine(kind: .sampleBuffer)
        let coordinator = DualEngineCoordinator(
            standardEngine: standard,
            makeCustomEngine: { custom },
            customEngineAvailability: { _ in .supported }
        )

        var readyGenerations: [Int] = []
        var failedGenerations: [Int] = []
        var endedGenerations: [Int] = []
        coordinator.callbacks.onReady = { gen, _, _ in readyGenerations.append(gen) }
        coordinator.callbacks.onFailed = { gen, _, _ in failedGenerations.append(gen) }
        coordinator.callbacks.onEnded = { gen, _ in endedGenerations.append(gen) }

        let ep1 = PlaybackEngineSource(url: streamURL, isCopy: false)
        let load1 = coordinator.load(source: ep1, at: 0, atDate: noon)
        _ = coordinator.setAudioEffects(PlaybackEngineEffects(voiceBoost: false, smartSpeed: true), at: 0, isWanted: true, atDate: noon)
        let activeGen = coordinator.currentGeneration
        XCTAssertNotEqual(load1.generation, activeGen)

        // Late ready/failed from outgoing standard engine must be dropped
        standard.callbacks.onReady?(load1.generation, PlaybackEngineReadyInfo(), noon)
        standard.callbacks.onFailed?(load1.generation, URLError(.timedOut), noon)
        // Late ended must still reach owner so QueuePlayer's `Left` check can classify it
        standard.callbacks.onEnded?(load1.generation, noon)
        // Current custom engine ready is forwarded
        custom.callbacks.onReady?(activeGen, PlaybackEngineReadyInfo(duration: 1800, isPositionedAtStart: true), noon)

        XCTAssertEqual(readyGenerations, [activeGen])
        XCTAssertTrue(failedGenerations.isEmpty)
        XCTAssertEqual(endedGenerations, [load1.generation])
    }

    // MARK: - Coordinator: sanitized engine selection & stretch summary telemetry

    func testEngineSelectionLogsOncePerLoadAndOnLiveHandoffWithoutURLs() {
        let standard = FakePlaybackEngine(kind: .standard)
        let custom = FakePlaybackEngine(kind: .sampleBuffer)
        let coordinator = DualEngineCoordinator(
            standardEngine: standard,
            makeCustomEngine: { custom },
            customEngineAvailability: { _ in .supported }
        )

        var selectedLogs: [String] = []
        coordinator.onEngineSelected = { details, _ in selectedLogs.append(details.text) }

        let streamSource = PlaybackEngineSource(url: streamURL, isCopy: false)
        _ = coordinator.load(source: streamSource, at: 0, resetFallback: true, atDate: noon)
        // Retrying the same load on the same engine must not spam selection logs.
        _ = coordinator.load(source: streamSource, at: 0, resetFallback: false, atDate: noon.addingTimeInterval(2))

        // Live toggle Smart Speed ON logs the transition to sample-buffer.
        _ = coordinator.setAudioEffects(
            PlaybackEngineEffects(voiceBoost: false, smartSpeed: true),
            at: 10,
            isWanted: true,
            atDate: noon.addingTimeInterval(5)
        )

        // New load of stored copy logs once.
        let copySource = PlaybackEngineSource(url: copyURL, isCopy: true)
        _ = coordinator.load(source: copySource, at: 0, resetFallback: true, atDate: noon.addingTimeInterval(10))

        XCTAssertEqual(selectedLogs, [
            " engine=standard from=stream",
            " engine=sample-buffer from=stream",
            " engine=sample-buffer from=stored"
        ])
        for line in selectedLogs {
            XCTAssertFalse(line.contains("example.com"))
            XCTAssertFalse(line.contains("private-token"))
            XCTAssertFalse(line.contains("/tmp/"))
        }
    }

    func testStretchSummaryIncludesUpfrontAndMidStreamFallbacksAndSuppressesStandardOnlyStretches() throws {
        // 1. Standard engine only (Smart Speed off) -> no stretch summary emitted.
        do {
            let standard = FakePlaybackEngine(kind: .standard)
            let coordinator = DualEngineCoordinator(standardEngine: standard)
            _ = coordinator.load(source: PlaybackEngineSource(url: streamURL, isCopy: false), at: 0, atDate: noon)
            coordinator.play(atRate: 1.0)
            XCTAssertNil(coordinator.takeStretchSummary(at: noon.addingTimeInterval(10)))
        }

        // 2. Upfront HLS fallback -> one summary line with engine=standard and fallbacks=1, then resets.
        do {
            let standard = FakePlaybackEngine(kind: .standard)
            let coordinator = DualEngineCoordinator(
                standardEngine: standard,
                makeCustomEngine: { FakePlaybackEngine(kind: .sampleBuffer) },
                customEngineAvailability: { source in
                    PlaybackEngineSupport.isHLSURL(source.url) ? .unsupported(.hlsStream) : .supported
                }
            )
            _ = coordinator.setAudioEffects(PlaybackEngineEffects(voiceBoost: false, smartSpeed: true), atDate: noon)
            _ = coordinator.load(source: PlaybackEngineSource(url: hlsURL, isCopy: false), at: 0, atDate: noon)

            let summary = try XCTUnwrap(coordinator.takeStretchSummary(at: noon.addingTimeInterval(30)))
            XCTAssertEqual(
                summary.logDetails.text,
                " engine=standard trimmed=0.00 cuts=0 underruns=0 flushes=0 fallbacks=1"
            )
            XCTAssertNil(coordinator.takeStretchSummary(at: noon.addingTimeInterval(60)))
        }

        // 3. Mid-stream fallback merges prior sample-buffer stats with fallbacks=1 into one summary.
        do {
            let standard = FakePlaybackEngine(kind: .standard)
            let custom = FakePlaybackEngine(kind: .sampleBuffer)
            let coordinator = DualEngineCoordinator(
                standardEngine: standard,
                makeCustomEngine: { custom },
                customEngineAvailability: { _ in .supported }
            )
            _ = coordinator.setAudioEffects(PlaybackEngineEffects(voiceBoost: false, smartSpeed: true), atDate: noon)
            let loaded = coordinator.load(source: PlaybackEngineSource(url: streamURL, isCopy: false), at: 0, atDate: noon)
            custom.pendingStretchSummary = PlaybackEngineStretchSummary(
                engine: .sampleBuffer,
                trimmedSeconds: 3.25,
                cuts: 5,
                underruns: 1,
                autoFlushes: 1
            )
            custom.callbacks.onFallbackToStandard?(loaded.generation, .decoderFailure, noon.addingTimeInterval(20))

            let summary = try XCTUnwrap(coordinator.takeStretchSummary(at: noon.addingTimeInterval(40)))
            XCTAssertEqual(
                summary.logDetails.text,
                " engine=standard trimmed=3.25 cuts=5 underruns=1 flushes=1 fallbacks=1"
            )
            XCTAssertNil(coordinator.takeStretchSummary(at: noon.addingTimeInterval(50)))
        }
    }
}

// MARK: - Lightweight fake engine conformer

@MainActor
final class FakePlaybackEngine: PlaybackEngine {
    let kind: PlaybackEngineKind
    var callbacks = PlaybackEngineCallbacks()

    var currentTime: Double = .nan
    var duration: Double?
    var bufferedSeconds: Double?
    var transportStatus: PlaybackEngineTransportStatus = .paused
    var isOutOfAudio: Bool = false
    var isReady: Bool = false
    var hasLoadedMedia: Bool = false
    var hasFailedLoad: Bool = false
    var isRateNonZero: Bool = false
    var loadedURL: URL?
    var chapterAsset: AVAsset?

    var loadedSources: [PlaybackEngineSource] = []
    var loadedPositions: [Double] = []
    var loadedGenerations: [Int] = []
    var lastBaseSpeed: Float = 1
    var lastEffects = PlaybackEngineEffects()
    var playCount = 0
    var pauseCount = 0
    var unloadCount = 0
    var resetCount = 0
    var clearPrefetchCount = 0
    var promotedTokens: [Int] = []
    var pendingStretchSummary: PlaybackEngineStretchSummary?

    private(set) var prefetchedToken: Int?
    private var prefetchedPosition: Double = 0

    init(kind: PlaybackEngineKind) {
        self.kind = kind
    }

    func load(source: PlaybackEngineSource, at position: Double, generation: Int) {
        loadedSources.append(source)
        loadedPositions.append(position)
        loadedGenerations.append(generation)
        loadedURL = source.url
        currentTime = position
        hasLoadedMedia = true
        hasFailedLoad = false
        isReady = false
    }

    func play(atRate baseSpeed: Float) {
        lastBaseSpeed = baseSpeed
        playCount += 1
        transportStatus = .playing
        isRateNonZero = true
    }

    func pause() {
        pauseCount += 1
        isOutOfAudio = false
        transportStatus = .paused
        isRateNonZero = false
    }

    var deferSeeks = false
    private var seeks: [(Double, @MainActor (Bool) -> Void)] = []

    func seek(to seconds: Double, completion: @escaping @MainActor (Bool) -> Void) {
        seeks.append((seconds, completion))
        if !deferSeeks { finishSeek(success: true) }
    }

    func finishSeek(success: Bool) {
        let (seconds, completion) = seeks.removeFirst()
        if success { currentTime = seconds }
        completion(success)
    }

    func setBaseSpeed(_ baseSpeed: Float) {
        lastBaseSpeed = baseSpeed
    }

    func setAudioEffects(_ effects: PlaybackEngineEffects) {
        lastEffects = effects
    }

    func unload() {
        unloadCount += 1
        hasLoadedMedia = false
        isReady = false
        loadedURL = nil
        currentTime = .nan
        transportStatus = .paused
        isRateNonZero = false
        prefetchedToken = nil
    }

    func resetAfterMediaServicesReset() {
        resetCount += 1
        unload()
    }

    func takeStretchSummary(at date: Date) -> PlaybackEngineStretchSummary? {
        defer { pendingStretchSummary = nil }
        return pendingStretchSummary
    }

    func prefetchNext(source: PlaybackEngineSource, at position: Double, token: Int) -> Bool {
        guard kind == .standard else { return false }
        prefetchedToken = token
        prefetchedPosition = position
        return true
    }

    func clearPrefetchedNext() {
        if prefetchedToken != nil {
            clearPrefetchCount += 1
        }
        prefetchedToken = nil
    }

    func promotePrefetchedNext(token: Int, generation: Int) -> PlaybackEnginePromotedPrefetch? {
        guard prefetchedToken == token else { return nil }
        prefetchedToken = nil
        promotedTokens.append(token)
        loadedGenerations.append(generation)
        currentTime = prefetchedPosition
        hasLoadedMedia = true
        isReady = true
        return PlaybackEnginePromotedPrefetch(isReady: true, readyInfo: PlaybackEngineReadyInfo())
    }
}
