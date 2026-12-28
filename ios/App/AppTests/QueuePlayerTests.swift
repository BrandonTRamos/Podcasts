import AVFoundation
import Foundation
import XCTest

/// Device boundaries absent on macOS. Drive the same player, routing, queue,
/// interruption policy and stored changes that run without JavaScript on iOS.
final class PlaybackLog {
    enum Subject { case loadedEpisode, episode(String?) }
    func record(_ what: StaticString, at: Date = Date(), about: Subject = .loadedEpisode, _ details: LogDetails = [:]) {}
    func loaded(_ id: String?, at: Date) {}
    func playback(_ status: PlaybackStatus, at: Double?) {}
}

final class Downloader {
    @MainActor var onRemoval: ((String) -> Void)?
    var store: DownloadStore?
    var checks: [String: Task<Bool, Never>] = [:]
    func verification(of id: String) -> Task<Bool, Never>? { checks.removeValue(forKey: id) }
    var copies: [String: URL] = [:]
    func copy(of id: String) -> DownloadCopy? {
        store?.localCopy(of: id) ?? copies[id].map { DownloadCopy(url: $0, manifest: nil) }
    }
    func artwork(at url: URL) -> URL? { nil }
}

@MainActor
final class AudioSession {
    let tell: (QueuePlayer.SessionEvent, Date) -> Void
    let isOnPhone = false
    let details: LogDetails = [:]
    init(record: @escaping (StaticString, Date, LogDetails) -> Void,
         tell: @escaping (QueuePlayer.SessionEvent, Date) -> Void) { self.tell = tell }
    func setUp() throws {}
    func activate() throws {}
}

@MainActor
final class LockScreen {
    let use: (QueuePlayer.Control) -> Void
    var now: NowPlaying?
    var hasNext = false
    var cover: String?
    init(keptArtwork: @escaping (URL) -> URL?, use: @escaping (QueuePlayer.Control) -> Void) { self.use = use }
    func setSkips(back: Double, forward: Double) {}
    func setHasNext(_ value: Bool) { hasNext = value }
    func show(_ value: NowPlaying?, artwork: URL?, book: String?) { now = value; cover = book }
    func played(to value: NowPlaying) { now = value }
    func fetchMissingArtwork() {}
}

@MainActor
final class QueuePlayerTests: XCTestCase {
    private let start = ContinuousClock.now
    private var elapsed: TimeInterval = 0
    private let standard = FakePlaybackEngine(kind: .standard)
    private let custom = FakePlaybackEngine(kind: .sampleBuffer)
    private lazy var file: URL = {
        let url = URL.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        addTeardownBlock { try? FileManager.default.removeItem(at: url) }
        return url
    }()
    private lazy var changes = StoredChanges(file: file) { _, _ in XCTFail("Failed to store listening change") }
    private var catalogStream: RangeStream?
    private let downloads = Downloader()
    private lazy var player = QueuePlayer(
        log: PlaybackLog(), changes: changes, downloads: downloads,
        coordinator: DualEngineCoordinator(standardEngine: standard, makeCustomEngine: { [custom] in custom },
                                           customEngineAvailability: { _ in .supported }),
        clock: { [unowned self] in self.start.advanced(by: .seconds(self.elapsed)) },
        bookStream: { [weak self] id, _ in
            if let stream = self?.catalogStream { return stream }
            if id == "unreachable" { throw BookStreamError.network }
            if id == "unsupported" { throw BookStreamError.unsupported }
            return RangeStream(format: "M4B", length: 100) { _ in Data() }
        }
    )

    private func episode(_ id: String) -> QueuePlayer.Item {
        QueuePlayer.Item(id: id, podcastId: "show", url: URL(string: "https://example.com/\(id).mp3"),
                         title: id, episode: ["id": id, "title": id])
    }

    private func grant(_ take: String = "a", expiry: TimeInterval = Date().timeIntervalSince1970 + 300,
                       intervals: [PreparedManifest.Interval] = [.init(start: 2, end: 4)]) -> PreparedGrant {
        let manifest = PreparedManifest(version: 1, recordingId: take, digest: String(repeating: take, count: 64),
            objectVersion: "v1", size: 8, format: "MP3", durationSeconds: 90, analysisVersion: "astra-6.3-v6",
            intervals: intervals)
        return PreparedGrant(manifest: manifest, url: URL(string: "https://fixture.invalid/\(take)?signature=private")!,
                             expiresAt: expiry)
    }

    private var offlineEpisode: Download.Wanted {
        Download.Wanted(episode: "one", details: Data(#"{"id":"one"}"#.utf8), address: episode("one").url!, artwork: nil)
    }

    private var offlineGrant: PreparedGrant {
        let manifest = PreparedManifest(version: 1, recordingId: "original",
            digest: "ef797c8118f02dfb649607dd5d3f8c7623048c9c063d532cc95c5ed7a898a64f",
            objectVersion: "version-one", size: 8, format: "MP3", durationSeconds: 90,
            analysisVersion: "astra-6.3-v6", intervals: [.init(start: 2, end: 4), .init(start: 5, end: 8), .init(start: 13, end: 17)])
        return PreparedGrant(manifest: manifest, url: grant().url, expiresAt: Date().timeIntervalSince1970 + 120)
    }

    private func offlineLibrary(_ owner: String = "A") throws -> DownloadLibraries {
        let root = URL.temporaryDirectory.appending(path: UUID().uuidString)
        addTeardownBlock { try? FileManager.default.removeItem(at: root) }
        let libraries = DownloadLibraries(in: root)
        try libraries.bind(owner)
        return libraries
    }

    private func deliver(_ task: DownloadTask, in store: DownloadStore,
                         bytes: String = "12345678", status: Int = 200) throws -> DownloadStore.Outcome {
        let temp = URL.temporaryDirectory.appending(path: UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: temp) }
        try Data(bytes.utf8).write(to: temp)
        return store.finished(task, file: temp, answer: DownloadAnswer(
            status: status, type: "audio/mpeg", address: offlineGrant.url, total: 8))
    }

    func testOfflinePreparedRelaunchKeepsTheExactRecordingAndBreaksAfterCloudExpiry() async throws {
        let libraries = try offlineLibrary()
        let store = try XCTUnwrap(libraries.active)
        let start = try XCTUnwrap(store.start(offlineEpisode, prepared: offlineGrant))
        store.hasStarted(start.task)
        XCTAssertEqual(try deliver(start.task, in: store), .stored(bytes: 8))

        try libraries.bind("B")
        downloads.store = try XCTUnwrap(libraries.active)
        changes.episodeOwner = "B"
        player.networkChanged(isOnline: false)
        player.load(episode("one"), at: 0, play: true)
        XCTAssertEqual(standard.loadedURL, offlineEpisode.address)
        XCTAssertNil(standard.loadedSources.last?.manifest)
        player.stop()
        try libraries.bind("A")
        downloads.store = try XCTUnwrap(libraries.active)
        _ = try downloads.store?.check()
        changes.episodeOwner = "A"
        player.prepared.lookup = { _, _ in XCTFail("Expired object must not be requested"); return nil }
        player.networkChanged(isOnline: false)
        player.load(episode("one"), at: 1, play: true, following: [episode("missing")])
        let source = try XCTUnwrap(standard.loadedSources.last)
        XCTAssertTrue(source.isCopy)
        XCTAssertEqual(try Data(contentsOf: source.url), Data("12345678".utf8))
        XCTAssertEqual(source.manifest, offlineGrant.manifest)
        XCTAssertEqual(source.manifest?.playbackIntervals, [.init(start: 2, end: 8), .init(start: 13, end: 17)])
        XCTAssertNil(source.prepared)
        player.setAudioEffects(voiceBoost: true, smartSpeed: true)
        XCTAssertEqual(custom.loadedSources.last?.manifest, offlineGrant.manifest)
        let generation = try play(custom, to: 120)
        custom.callbacks.onEnded?(generation, Date())
        XCTAssertEqual(player.lockScreen.now?.title, "missing")
        XCTAssertEqual((player.state["loaded"] as? [String: Any])?["status"] as? String, "failed")
    }

    func testOfflineRestoreWaitsForTheSelectedCopyBeforeChoosingTheStream() async throws {
        let libraries = try offlineLibrary()
        let store = try XCTUnwrap(libraries.active)
        let start = try XCTUnwrap(store.start(offlineEpisode, prepared: offlineGrant))
        XCTAssertEqual(try deliver(start.task, in: store), .stored(bytes: 8))
        let file = try XCTUnwrap(store.copy(of: "one"))
        try Data("12345678".utf8).write(to: file, options: .atomic)
        let job = try XCTUnwrap(store.receiptChecks().first)
        downloads.store = store
        downloads.checks["one"] = Task { @MainActor in
            guard let verified = job.verify() else { return false }
            return store.accept(verified)
        }
        changes.episodeOwner = "A"
        player.networkChanged(isOnline: false)
        player.load(episode("one"), at: 1, play: true)
        XCTAssertTrue(standard.loadedSources.isEmpty)
        _ = try await waitForLoad(standard, count: 1)
        XCTAssertEqual(standard.loadedSources.last?.manifest, offlineGrant.manifest)
        XCTAssertTrue(standard.loadedSources.last?.isCopy == true)
    }

    func testOfflinePreparedRejectsWrongBytesAndAnEqualLengthReplacement() async throws {
        let libraries = try offlineLibrary()
        let store = try XCTUnwrap(libraries.active)
        let first = try XCTUnwrap(store.start(offlineEpisode, prepared: offlineGrant))
        XCTAssertEqual(try deliver(first.task, in: store, bytes: "87654321"), .failed(.unavailable))
        XCTAssertNil(store.localCopy(of: "one"))
        let retry = try XCTUnwrap(store.start(offlineEpisode, prepared: offlineGrant))
        XCTAssertEqual(try deliver(retry.task, in: store), .stored(bytes: 8))
        let saved = try XCTUnwrap(store.copy(of: "one"))
        try Data("87654321".utf8).write(to: saved, options: .atomic)
        XCTAssertNil(store.localCopy(of: "one"))
        try libraries.bind("A")
        downloads.store = try XCTUnwrap(libraries.active)
        _ = try downloads.store?.check()
        changes.episodeOwner = "A"
        player.load(episode("one"), at: 0, play: true)
        XCTAssertEqual(standard.loadedURL, offlineEpisode.address)
        XCTAssertNil(standard.loadedSources.last?.manifest)
    }

    func testOfflinePreparedInterruptionReauthorizesOnlyThePinnedVersionAndResumesCompleteBytes() async throws {
        let libraries = try offlineLibrary()
        let store = try XCTUnwrap(libraries.active)
        let available = offlineGrant
        var pins: [PreparedManifest?] = []
        player.prepared.lookup = { id, pin in
            XCTAssertEqual(id, "one")
            pins.append(pin)
            return available
        }
        let request = try XCTUnwrap(libraries.request(offlineEpisode))
        let firstGrant = await request.resolve(using: player.prepared)
        let first = try XCTUnwrap(libraries.startPodcast(request, grant: firstGrant))
        XCTAssertEqual(first.address, available.url)
        store.hasStarted(first.transfer.task)
        let resume = Data(available.url.absoluteString.utf8)
        XCTAssertEqual(store.stopped(first.transfer.task, Failure(URLError(.networkConnectionLost)),
            isCancelled: false, bytes: 3, resumeData: resume), .interrupted)
        XCTAssertNil(store.localCopy(of: "one"))

        let next = try XCTUnwrap(libraries.request(offlineEpisode))
        let replacement = grant("b")
        player.prepared.lookup = { _, _ in replacement }
        let wrong = await next.resolve(using: player.prepared)
        XCTAssertNil(wrong)
        XCTAssertNil(try libraries.startPodcast(next, grant: wrong))
        let interrupted = try XCTUnwrap(store.downloads().first)
        XCTAssertEqual(interrupted.state, .interrupted)
        XCTAssertEqual(interrupted.reason, .unavailable)
        XCTAssertEqual(interrupted.prepared, available.manifest)
        player.prepared.lookup = { _, pin in pins.append(pin); return available }
        let resumed = try XCTUnwrap(libraries.request(offlineEpisode))
        let renewed = await resumed.resolve(using: player.prepared)
        let retry = try XCTUnwrap(libraries.startPodcast(resumed, grant: renewed))
        XCTAssertEqual(pins, [nil, available.manifest])
        XCTAssertEqual(retry.resumeData, resume)
        store.hasStarted(retry.transfer.task)
        XCTAssertEqual(try deliver(first.transfer.task, in: store, bytes: "87654321"), .none)
        XCTAssertEqual(try deliver(retry.transfer.task, in: store, status: 206), .stored(bytes: 8))
        downloads.store = store
        changes.episodeOwner = "A"
        player.networkChanged(isOnline: false)
        player.load(episode("one"), at: 0, play: true)
        XCTAssertEqual(standard.loadedSources.last?.manifest, available.manifest)
    }

    func testOfflinePreparedLateGrantAndFileCannotEnterAnotherLibraryOrSurviveSignOut() async throws {
        let libraries = try offlineLibrary()
        let first = try XCTUnwrap(libraries.request(offlineEpisode))
        let available = offlineGrant
        player.prepared.lookup = { _, _ in available }
        let approved = await first.resolve(using: player.prepared)
        let active = try XCTUnwrap(libraries.startPodcast(first, grant: approved))
        let transfer = try XCTUnwrap(libraries.transfer(active.transfer.description))
        XCTAssertTrue(transfer.task.prepared)
        XCTAssertEqual(try XCTUnwrap(libraries.active).cutOff(transfer.task), .interrupted)
        let pending = try XCTUnwrap(libraries.request(offlineEpisode))
        try libraries.clear("A")
        try libraries.bind("B")
        XCTAssertNil(libraries.forReport(transfer))
        XCTAssertNil(try libraries.startPodcast(pending, grant: approved))
        let store = try XCTUnwrap(libraries.active)
        let ordinary = try XCTUnwrap(store.start(offlineEpisode))
        XCTAssertEqual(try deliver(ordinary.task, in: store, bytes: "87654321"), .stored(bytes: 8))
        XCTAssertNil(try libraries.request(offlineEpisode))
        downloads.store = store
        changes.episodeOwner = "B"
        player.networkChanged(isOnline: false)
        player.load(episode("one"), at: 0, play: true)
        XCTAssertTrue(standard.loadedSources.last?.isCopy == true)
        XCTAssertNil(standard.loadedSources.last?.manifest)
        XCTAssertEqual(try Data(contentsOf: XCTUnwrap(standard.loadedURL)), Data("87654321".utf8))
        try libraries.bind("A")
        XCTAssertNil(libraries.forReport(transfer))
        XCTAssertNil(libraries.active?.localCopy(of: "one"))
    }

    func testOfflinePreparedDeletionCancelsPendingLookupAndNeverLabelsANewOrdinaryCopy() async throws {
        let libraries = try offlineLibrary()
        let store = try XCTUnwrap(libraries.active)
        let pending = try XCTUnwrap(libraries.request(offlineEpisode))
        _ = try libraries.remove("one")
        XCTAssertNil(try libraries.startPodcast(pending, grant: offlineGrant))

        let first = try XCTUnwrap(store.start(offlineEpisode, prepared: offlineGrant))
        XCTAssertEqual(try deliver(first.task, in: store), .stored(bytes: 8))
        let saved = try XCTUnwrap(store.localCopy(of: "one"))
        XCTAssertNil(try libraries.request(offlineEpisode))
        _ = try libraries.remove("one")
        XCTAssertFalse(FileManager.default.fileExists(atPath: saved.url.path))
        XCTAssertNil(store.localCopy(of: "one"))

        let request = try XCTUnwrap(libraries.request(offlineEpisode))
        let ordinary = try XCTUnwrap(libraries.startPodcast(request, grant: nil))
        XCTAssertEqual(ordinary.address, offlineEpisode.address)
        XCTAssertEqual(try deliver(first.task, in: store), .none)
        XCTAssertEqual(try deliver(ordinary.transfer.task, in: store), .stored(bytes: 8))
        try libraries.bind("A")
        changes.episodeOwner = "A"
        downloads.store = libraries.active
        _ = try downloads.store?.check()
        player.networkChanged(isOnline: false)
        player.load(episode("one"), at: 0, play: true)
        XCTAssertTrue(standard.loadedSources.last?.isCopy == true)
        XCTAssertNil(standard.loadedSources.last?.manifest)
    }

    func testOfflinePreparedReplacementAtTheSamePathDiscardsPrefetchedAudio() async throws {
        let libraries = try offlineLibrary()
        let store = try XCTUnwrap(libraries.active)
        let ordinary = try XCTUnwrap(store.start(offlineEpisode))
        XCTAssertEqual(try deliver(ordinary.task, in: store, bytes: "87654321"), .stored(bytes: 8))
        let original = try XCTUnwrap(store.copy(of: "one"))
        downloads.store = store
        downloads.copies["current"] = URL(filePath: "/offline.mp3")
        changes.episodeOwner = "A"
        player.networkChanged(isOnline: false)
        player.load(episode("current"), at: 0, play: true, following: [episode("one")])
        _ = try play(standard, to: 110)
        XCTAssertNotNil(standard.prefetchedToken)
        try FileManager.default.removeItem(at: original)
        let retry = try XCTUnwrap(store.start(offlineEpisode, prepared: offlineGrant))
        XCTAssertEqual(try deliver(retry.task, in: store), .stored(bytes: 8))
        player.lockScreen.use(.next)
        XCTAssertTrue(standard.promotedTokens.isEmpty)
        XCTAssertEqual(standard.loadedSources.last?.manifest, offlineGrant.manifest)
    }

    func testOfflinePreparedExpiredTransferRetriesOnceWithTheSamePinAfterRelaunch() async throws {
        let libraries = try offlineLibrary()
        let store = try XCTUnwrap(libraries.active)
        let first = try XCTUnwrap(store.start(offlineEpisode, prepared: offlineGrant))
        XCTAssertEqual(try deliver(first.task, in: store, bytes: "123"), .interrupted)
        XCTAssertNil(store.localCopy(of: "one"))
        let held = try XCTUnwrap(store.start(offlineEpisode, prepared: offlineGrant))
        store.hasStarted(held.task)
        let sensitive = Data(offlineGrant.url.absoluteString.utf8)
        XCTAssertEqual(store.stopped(held.task, Failure(URLError(.networkConnectionLost)),
            isCancelled: false, bytes: 3, resumeData: sensitive), .interrupted)
        try libraries.bind("A")
        let reopened = try XCTUnwrap(libraries.active)
        XCTAssertEqual(try reopened.downloads().first?.wanted.address, offlineEpisode.address)
        let request = try XCTUnwrap(libraries.request(offlineEpisode))
        let resumed = try XCTUnwrap(libraries.startPodcast(request, grant: offlineGrant))
        XCTAssertNil(resumed.resumeData)
        XCTAssertEqual(try deliver(resumed.transfer.task, in: reopened, status: 403), .interrupted)
        let renewal = try XCTUnwrap(libraries.request(offlineEpisode))
        let fresh = PreparedGrant(manifest: offlineGrant.manifest, url: grant("renewed").url,
                                  expiresAt: Date().timeIntervalSince1970 + 300)
        player.prepared.lookup = { _, pin in
            XCTAssertEqual(pin, fresh.manifest)
            return fresh
        }
        let renewedGrant = await renewal.resolve(using: player.prepared)
        let retry = try XCTUnwrap(libraries.startPodcast(renewal, grant: renewedGrant))
        XCTAssertEqual(retry.address, fresh.url)
        XCTAssertNil(retry.resumeData)
        XCTAssertEqual(try deliver(retry.transfer.task, in: reopened, status: 403), .failed(.unavailable))
        XCTAssertNil(reopened.localCopy(of: "one"))
    }

    private func waitForLoad(_ engine: FakePlaybackEngine, count: Int) async throws -> Int {
        let deadline = ContinuousClock.now.advanced(by: .seconds(3))
        while engine.loadedGenerations.count < count {
            guard ContinuousClock.now < deadline else { throw URLError(.timedOut) }
            await Task.yield()
        }
        return try XCTUnwrap(engine.loadedGenerations.last)
    }

    // A 180 s source with a 10 s pre-roll, 30 s mid-roll and 20 s post-roll.
    private var edited: PreparedGrant {
        let manifest = PreparedManifest(version: 2, recordingId: "edited", digest: offlineGrant.manifest.digest,
            objectVersion: "version-two", size: 8, format: "MP3", durationSeconds: 120, analysisVersion: "astra-6.3-v7",
            intervals: [], timeline: .init(sourceDurationSeconds: 180, removed: [
                .init(start: 0, end: 10), .init(start: 40, end: 70), .init(start: 160, end: 180),
            ]))
        return PreparedGrant(manifest: manifest, url: offlineGrant.url, expiresAt: Date().timeIntervalSince1970 + 300)
    }

    func testPlayOriginalReplacesTheCurrentEditedDownloadWithoutChangingItOrTheNextSelection() async throws {
        changes.episodeOwner = "A"
        let libraries = try offlineLibrary()
        let store = try XCTUnwrap(libraries.active)
        downloads.store = store
        let start = try XCTUnwrap(store.start(offlineEpisode, prepared: edited))
        XCTAssertEqual(try deliver(start.task, in: store), .stored(bytes: 8))
        var requests = [String]()
        let available = edited
        player.prepared.lookup = { id, _ in requests.append(id); return available }
        player.setAutomaticAdSkipping(true)
        player.load(episode("one"), at: 75, play: true)
        XCTAssertEqual(standard.loadedPositions, [35])
        let previous = try play(standard, to: 45)
        XCTAssertEqual(player.lockScreen.now?.position, 85)
        player.load(episode("one"), at: 85, play: true, publisher: true)
        standard.callbacks.onEnded?(previous, Date())
        XCTAssertTrue(requests.isEmpty)
        XCTAssertEqual(standard.loadedURL, episode("one").url)
        XCTAssertEqual(standard.loadedPositions.last, 0)
        XCTAssertNil(standard.loadedSources.last?.manifest)
        XCTAssertEqual(try journal("position").last?["position"] as? Double, 85)
        XCTAssertTrue(try journal("finished").isEmpty)
        _ = try play(standard, to: 7)
        player.pause(by: "listener")
        player.play(by: "listener")
        XCTAssertEqual(standard.loadedURL, episode("one").url)
        XCTAssertEqual(standard.loadedPositions.count, 2)
        XCTAssertEqual(store.localCopy(of: "one")?.manifest, available.manifest)
        player.load(episode("two"), at: 35, play: true)
        _ = try await waitForLoad(standard, count: 3)
        XCTAssertEqual(requests, ["two"])
        XCTAssertEqual(standard.loadedSources.last?.manifest, available.manifest)
        XCTAssertEqual(standard.loadedPositions.last, 25)
    }

    func testPlayOriginalCancelsPendingLookupAndFailureCannotChangeTheJournal() async throws {
        changes.episodeOwner = "A"
        var pending: CheckedContinuation<PreparedGrant?, Never>?
        let requested = expectation(description: "Lookup in progress")
        let returned = expectation(description: "Late lookup finished")
        player.prepared.lookup = { _, _ in
            let grant = await withCheckedContinuation { pending = $0; requested.fulfill() }
            returned.fulfill()
            return grant
        }
        player.load(episode("one"), at: 80, play: true)
        await fulfillment(of: [requested], timeout: 2)
        player.load(episode("one"), at: 0, play: true, publisher: true)
        pending?.resume(returning: edited)
        await fulfillment(of: [returned], timeout: 2)
        XCTAssertEqual(standard.loadedPositions, [0])
        XCTAssertEqual(standard.loadedURL, episode("one").url)
        let generation = try XCTUnwrap(standard.loadedGenerations.last)
        standard.callbacks.onFailed?(generation, URLError(.fileDoesNotExist), Date())
        standard.callbacks.onEnded?(generation, Date())
        player.stop()
        XCTAssertTrue(try changes.read(owner: "A").isEmpty)
    }

    func testEditedDownloadCompletedDuringLookupTakesPriorityAndCannotChangeAfterPlayback() async throws {
        changes.episodeOwner = "A"
        let libraries = try offlineLibrary()
        let store = try XCTUnwrap(libraries.active)
        downloads.store = store
        let start = try XCTUnwrap(store.start(offlineEpisode, prepared: edited))
        var pending: CheckedContinuation<PreparedGrant?, Never>?
        let requested = expectation(description: "Lookup in progress")
        player.prepared.lookup = { _, _ in
            await withCheckedContinuation { pending = $0; requested.fulfill() }
        }
        player.load(episode("one"), at: 90, play: true)
        await fulfillment(of: [requested], timeout: 2)
        XCTAssertEqual(try deliver(start.task, in: store), .stored(bytes: 8))
        pending?.resume(returning: offlineGrant)
        _ = try await waitForLoad(standard, count: 1)
        XCTAssertEqual(standard.loadedSources.last?.manifest, edited.manifest)
        XCTAssertTrue(standard.loadedSources.last?.isCopy == true)
        XCTAssertEqual(standard.loadedPositions, [50])
        let generation = try play(standard, to: 52)
        _ = try store.remove("one")
        standard.callbacks.onFailed?(generation, URLError(.fileDoesNotExist), Date())
        let state = try XCTUnwrap(player.state["loaded"] as? [String: Any])
        XCTAssertEqual(state["offerPublisher"] as? Bool, true)
        XCTAssertEqual(standard.loadedPositions, [50])
        player.playPublisher()
        XCTAssertEqual(standard.loadedURL, episode("one").url)
        XCTAssertEqual(standard.loadedPositions.last, 0)
        XCTAssertNil(standard.loadedSources.last?.manifest)
    }

    func testEditedClockResumeInsideABreakRelativeStepsHandoffAndPauseUseSourceTime() async throws {
        changes.episodeOwner = "A"
        let available = edited
        player.prepared.lookup = { _, _ in available }
        player.setAutomaticAdSkipping(true)
        player.load(episode("one"), at: 55, play: true)
        _ = try await waitForLoad(standard, count: 1)
        XCTAssertEqual(standard.loadedPositions, [30])
        _ = try play(standard, to: 35)
        XCTAssertEqual(player.lockScreen.now?.position, 75)
        let state = try XCTUnwrap(player.state["loaded"] as? [String: Any])
        XCTAssertEqual(state["duration"] as? Double, 180)
        XCTAssertNil(state["undoSkip"])
        player.seek(to: 60, relativeSeconds: -15)
        XCTAssertEqual(standard.currentTime, 20)
        XCTAssertEqual(player.lockScreen.now?.position, 30)
        player.lockScreen.use(.skipForward(offered: 30))
        XCTAssertEqual(standard.currentTime, 50)
        XCTAssertEqual(player.lockScreen.now?.position, 90)
        player.seek(to: 45)
        XCTAssertEqual(standard.currentTime, 30)
        XCTAssertEqual(player.lockScreen.now?.position, 70)
        player.setAudioEffects(voiceBoost: true, smartSpeed: true)
        XCTAssertEqual(custom.loadedPositions, [30])
        XCTAssertEqual(custom.loadedSources.last?.manifest, available.manifest)
        _ = try play(custom, to: 29.9)
        custom.currentTime = 30.1
        player.pause(by: "listener")
        XCTAssertEqual(try journal("position").last?["position"] as? Double, 70.1)
    }

    func testEditedTrailingBreakResumesBeforeAudibleEndAndOrdinarySessionStaysOrdinary() async throws {
        changes.episodeOwner = "A"
        let available = edited
        player.prepared.lookup = { _, _ in available }
        player.load(episode("one"), at: 170, play: true)
        let generation = try await waitForLoad(standard, count: 1)
        standard.isReady = true
        standard.duration = 120
        standard.callbacks.onReady?(generation, PlaybackEngineReadyInfo(duration: 120), Date())
        XCTAssertEqual(standard.currentTime, 115)
        XCTAssertEqual(player.lockScreen.now?.position, 155)
        player.stop()
        player.setAutomaticAdSkipping(false)
        player.load(episode("one"), at: 75, play: true)
        XCTAssertEqual(standard.loadedURL, episode("one").url)
        XCTAssertNil(standard.loadedSources.last?.manifest)
        player.setAutomaticAdSkipping(true)
        let libraries = try offlineLibrary()
        let store = try XCTUnwrap(libraries.active)
        downloads.store = store
        let start = try XCTUnwrap(store.start(offlineEpisode, prepared: edited))
        XCTAssertEqual(try deliver(start.task, in: store), .stored(bytes: 8))
        player.pause(by: "listener")
        player.play(by: "listener")
        XCTAssertEqual(standard.loadedURL, episode("one").url)
        player.stop()
        player.networkChanged(isOnline: false)
        player.load(episode("one"), at: 75, play: true)
        XCTAssertEqual(standard.loadedSources.last?.manifest, available.manifest)
        XCTAssertEqual(standard.loadedPositions.last, 35)
        player.load(episode("one"), at: 0, play: true, publisher: true)
        XCTAssertEqual(standard.loadedPositions.last, 35)
    }

    func testFirstPlayAfterColdCueRechecksAccessWithoutRetargetingAnAlreadyHeardEpisode() async throws {
        changes.episodeOwner = "A"
        let available = edited
        player.load(episode("one"), at: 90, play: false)
        XCTAssertEqual(standard.loadedURL, episode("one").url)
        var requests = [String]()
        player.prepared.lookup = { id, _ in requests.append(id); return available }
        player.setAutomaticAdSkipping(true)
        player.play(by: "app")
        _ = try await waitForLoad(standard, count: 2)
        XCTAssertEqual(standard.loadedSources.last?.manifest, available.manifest)
        XCTAssertEqual(standard.loadedPositions.last, 50)
        player.setAutomaticAdSkipping(false)
        player.load(episode("two"), at: 30, play: true)
        _ = try play(standard, to: 40)
        player.pause(by: "listener")
        player.setAutomaticAdSkipping(true)
        player.play(by: "app")
        XCTAssertEqual(standard.loadedURL, episode("two").url)
        XCTAssertEqual(requests, ["one"])
    }

    func testExplicitPlayRecoversAnOfflineStallFromAnEditedDownloadForBothPublisherPaths() async throws {
        changes.episodeOwner = "A"
        let libraries = try offlineLibrary()
        let store = try XCTUnwrap(libraries.active)
        downloads.store = store
        for original in [false, true] {
            player.networkChanged(isOnline: true)
            player.load(episode("one"), at: 0, play: true, publisher: original)
            let generation = try play(standard, to: 90)
            let start = try XCTUnwrap(store.start(offlineEpisode, prepared: edited))
            XCTAssertEqual(try deliver(start.task, in: store), .stored(bytes: 8))
            player.networkChanged(isOnline: false)
            // Pausing buffered audio offline is still a resume of this stream.
            player.pause(by: "app")
            player.play(by: "app")
            XCTAssertEqual(standard.loadedURL, episode("one").url)
            standard.isOutOfAudio = true
            standard.transportStatus = .waiting
            standard.callbacks.onStatusChanged?(generation, .waiting, true, false, Date())
            XCTAssertEqual(standard.loadedURL, episode("one").url)
            // While waiting the UI offers Pause. Both engines clear their
            // out-of-audio signal on pause, before the listener can retry.
            player.pause(by: "app")
            XCTAssertFalse(standard.isOutOfAudio)
            player.play(by: "app")
            XCTAssertEqual(standard.loadedSources.last?.manifest, edited.manifest)
            XCTAssertEqual(standard.loadedPositions.last, 50)
            XCTAssertTrue(standard.loadedSources.last?.isCopy == true)
            player.stop()
            _ = try store.remove("one")
        }
    }

    func testEditedOpeningStartsWithoutAnotherSeekAndClosingBreakFinishesAtSourceEnd() async throws {
        changes.episodeOwner = "A"
        let available = edited
        player.prepared.lookup = { _, _ in available }
        player.load(episode("one"), at: 0, play: true)
        _ = try await waitForLoad(standard, count: 1)
        standard.deferSeeks = true
        let generation = try play(standard, to: 1)
        XCTAssertEqual(player.lockScreen.now?.position, 11)
        standard.currentTime = 119.9
        standard.callbacks.onPeriodicPosition?(generation, 119.9)
        standard.currentTime = 120
        standard.callbacks.onEnded?(generation, Date())
        XCTAssertEqual(try journal("finished").last?["position"] as? Double, 180)
        XCTAssertEqual(player.lockScreen.now?.position, 180)
    }

    func testPreparedPlaybackPrefersLocalThenReadyAndNeverChangesAnOrdinaryStream() async throws {
        changes.episodeOwner = "A"
        let available = grant()
        var ready = false
        var requests: [String] = []
        player.prepared.lookup = { id, _ in
            requests.append(id)
            return ready ? available : nil
        }
        downloads.copies["local"] = URL(filePath: "/offline.mp3")
        player.load(episode("local"), at: 0, play: true)
        XCTAssertTrue(standard.loadedSources.last?.isCopy == true)
        XCTAssertTrue(requests.isEmpty)
        player.load(episode("late"), at: 12, play: true)
        _ = try await waitForLoad(standard, count: 2)
        ready = true
        player.setAudioEffects(voiceBoost: true, smartSpeed: true)
        XCTAssertEqual(custom.loadedSources.last?.url, episode("late").url)
        XCTAssertNil(custom.loadedSources.last?.prepared)
        player.load(episode("ready"), at: 15, play: true)
        _ = try await waitForLoad(custom, count: 2)
        let stream = try XCTUnwrap(custom.loadedSources.last?.prepared)
        XCTAssertEqual(stream.manifest, available.manifest)
        XCTAssertFalse(custom.loadedSources.last!.url.absoluteString.contains("signature"))
        XCTAssertFalse(String(describing: player.state).contains("signature"))
        player.setAudioEffects(voiceBoost: false, smartSpeed: false)
        XCTAssertTrue(standard.loadedSources.last?.prepared === stream)
        XCTAssertEqual(requests, ["late", "ready"])
    }

    func testExpiringRangeRenewsOnlyThePinnedTakeEvenAtTheSameDuration() async throws {
        changes.episodeOwner = "A"
        let first = grant(expiry: Date().timeIntervalSince1970 + 3)
        let other = grant("b")
        var pins: [PreparedManifest] = []
        player.prepared.lookup = { _, pin in
            guard let pin else { return first }
            pins.append(pin)
            return other
        }
        player.load(episode("one"), at: 35, play: true)
        _ = try await waitForLoad(standard, count: 1)
        let stream = try XCTUnwrap(standard.loadedSources.last?.prepared)
        do {
            _ = try await stream.read(2..<6)
            XCTFail("A replacement must not supply a single byte")
        } catch {
            XCTAssertEqual((error as? URLError)?.code, .userAuthenticationRequired)
        }
        XCTAssertEqual(pins, [first.manifest])
        XCTAssertEqual(stream.manifest, first.manifest)
        XCTAssertTrue(try changes.read(owner: "A").isEmpty)
    }

    func testPlayerRequestsAuthenticatedGrantAndReadsRenewedVersionSpecificRange() async throws {
        changes.episodeOwner = "A"
        let token = LockedSession().token(expiry: 5000)
        let endpoint = LockedSession().endpoint
        let digest = String(repeating: "a", count: 64)
        player.prepared.configure(endpoint: endpoint, token: token, owner: "A", readSession: { nil }, now: { 1000 }) { request in
            let url = try XCTUnwrap(request.url)
            if url == endpoint {
                XCTAssertEqual(request.value(forHTTPHeaderField: "Authorization"), token)
                let body = try JSONSerialization.jsonObject(with: XCTUnwrap(request.httpBody)) as? [String: Any]
                let variables = try XCTUnwrap(body?["variables"] as? [String: String])
                XCTAssertEqual(variables["episodeId"], "one")
                let renewal = variables["recordingId"] != nil
                if renewal {
                    XCTAssertEqual(variables["recordingId"], "take")
                    XCTAssertEqual(variables["objectVersion"], "v1")
                    XCTAssertEqual(variables["digest"], digest)
                }
                let grant: [String: Any] = [
                    "recordingId": "take", "objectVersion": "v1", "digest": digest, "version": 1,
                    "durationSeconds": 90, "size": 8, "format": "MP3", "analysisVersion": "test", "intervals": [],
                    "mp3Index": ["offsets": "invalid"],
                    "url": "https://media.invalid/audio?renewed=\(renewal)",
                    "expiresAt": Date().timeIntervalSince1970 + (renewal ? 300 : 3)
                ]
                let json = String(decoding: try JSONSerialization.data(withJSONObject: grant), as: UTF8.self)
                return (try JSONSerialization.data(withJSONObject: ["data": ["preparedPlayback": json]]),
                        HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: nil)!)
            }
            XCTAssertEqual(url.absoluteString, "https://media.invalid/audio?renewed=true")
            XCTAssertNil(request.value(forHTTPHeaderField: "Authorization"))
            XCTAssertEqual(request.value(forHTTPHeaderField: "Range"), "bytes=2-5")
            return (Data([2, 3, 4, 5]), HTTPURLResponse(url: url, statusCode: 206, httpVersion: nil,
                headerFields: ["Content-Range": "bytes 2-5/8", "x-amz-version-id": "v1"])!)
        }
        player.load(episode("one"), at: 0, play: true)
        _ = try await waitForLoad(standard, count: 1)
        let stream = try XCTUnwrap(standard.loadedSources.last?.prepared)
        XCTAssertNil(stream.mp3Index)
        let bytes = try await stream.read(2..<6)
        XCTAssertEqual(bytes, Data([2, 3, 4, 5]))
        // Smart Speed must use that same grant for a bounded cache fill.
        let delivered = expectation(description: "Pinned PCM range delivered")
        let request = HTTPByteRequest(url: stream.cacheURL, byteRange: HTTPByteRange(start: 2, end: 5))
        let task = stream.start(request, callbacks: HTTPByteTaskCallbacks(onResponse: { response in
            XCTAssertEqual(response.contentRange, HTTPContentRange(start: 2, end: 5, totalLength: 8))
        }, onData: { data in
            XCTAssertEqual(data, Data([2, 3, 4, 5]))
            delivered.fulfill()
        }, onComplete: { error in XCTAssertNil(error) }))
        await fulfillment(of: [delivered], timeout: 3)
        withExtendedLifetime(task) {}
    }

    /// The page configures playback once, then sleeps. Only the Keychain and HTTPS remain available.
    @MainActor
    private final class LockedSession {
        let endpoint = URL(string: "https://example.appsync-api.us-east-1.amazonaws.com/graphql")!
        let refresh = UUID().uuidString
        var now: TimeInterval = 1_000
        var duringRefresh: (() -> Void)?
        var didRead: (() -> Void)?
        var signedOut = false
        var revoked = false
        var denyGrant = false
        var savedExpiry = 1100
        var savedOwner = "A"
        var suspended: CheckedContinuation<Void, Never>?
        var suspendNextRefresh = false
        var renewals = 0
        var grants = 0
        var ranges = 0

        func token(expiry: Int, owner: String = "A") -> String {
            let payload = """
                {"sub":"\(owner)","token_use":"access","client_id":"example","origin_jti":"fixture","exp":\(expiry),\
                "iss":"https://cognito-idp.us-east-1.amazonaws.com/us-east-1_fixture"}
                """
            let body = Data(payload.utf8).base64EncodedString().replacingOccurrences(of: "=", with: "")
                .replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_")
            return "fixture.\(body).invalid"
        }

        func item() -> String {
            didRead?()
            if signedOut { return #"{"version":1,"tokens":{},"clearing":"A"}"# }
            let prefix = "CognitoIdentityServiceProvider.example"
            return """
                {"version":1,"owner":"A","tokens":{"\(prefix).LastAuthUser":"listener",\
                "\(prefix).listener.accessToken":"\(token(expiry: savedExpiry, owner: savedOwner))","\(prefix).listener.refreshToken":"\(refresh)"}}
                """
        }

        func respond(_ request: URLRequest) async throws -> (Data, HTTPURLResponse) {
            let url = try XCTUnwrap(request.url)
            func reply(_ data: Data, _ status: Int = 200, _ fields: [String: String]? = nil) -> (Data, HTTPURLResponse) {
                (data, HTTPURLResponse(url: url, statusCode: status, httpVersion: nil, headerFields: fields)!)
            }
            if url.host == "media.invalid" {
                ranges += 1
                XCTAssertEqual(url.query, "renewed=true")
                XCTAssertNil(request.value(forHTTPHeaderField: "Authorization"))
                XCTAssertEqual(request.value(forHTTPHeaderField: "Range"), "bytes=2-5")
                return reply(Data([2, 3, 4, 5]), 206, ["Content-Range": "bytes 2-5/8", "x-amz-version-id": "v1"])
            }
            let body = try JSONSerialization.jsonObject(with: XCTUnwrap(request.httpBody)) as? [String: Any]
            if url.absoluteString == "https://cognito-idp.us-east-1.amazonaws.com/" {
                renewals += 1
                if suspendNextRefresh {
                    suspendNextRefresh = false
                    await withCheckedContinuation { suspended = $0; duringRefresh?() }
                } else { duringRefresh?() }
                XCTAssertEqual(request.value(forHTTPHeaderField: "X-Amz-Target"), "AWSCognitoIdentityProviderService.InitiateAuth")
                XCTAssertEqual(body?["AuthFlow"] as? String, "REFRESH_TOKEN_AUTH")
                XCTAssertEqual(body?["ClientId"] as? String, "example")
                XCTAssertEqual(body?["AuthParameters"] as? [String: String], ["REFRESH_TOKEN": refresh])
                if revoked { return reply(Data(#"{"__type":"NotAuthorizedException"}"#.utf8), 400) }
                return reply(try JSONSerialization.data(withJSONObject: ["AuthenticationResult": ["AccessToken": token(expiry: 5000)]]))
            }
            XCTAssertEqual(url, endpoint)
            grants += 1
            let variables = try XCTUnwrap(body?["variables"] as? [String: String])
            let pinned = variables["recordingId"] != nil
            let digest = String(repeating: "a", count: 64)
            if pinned {
                XCTAssertEqual(variables, ["episodeId": "one", "recordingId": "take", "digest": digest, "objectVersion": "v1"])
            }
            guard request.value(forHTTPHeaderField: "Authorization") == token(expiry: now < 1100 ? 1100 : 5000)
            else { return reply(Data(), 401) }
            if denyGrant { return reply(Data(#"{"data":{"preparedPlayback":null}}"#.utf8)) }
            let grant: [String: Any] = [
                "recordingId": "take", "objectVersion": "v1", "digest": digest, "version": 1,
                "durationSeconds": 90, "size": 8, "format": "MP3", "analysisVersion": "test", "intervals": [],
                "url": "https://media.invalid/audio?renewed=\(pinned)",
                "expiresAt": Date().timeIntervalSince1970 + (pinned ? 300 : 5)
            ]
            let json = String(decoding: try JSONSerialization.data(withJSONObject: grant), as: UTF8.self)
            return reply(try JSONSerialization.data(withJSONObject: ["data": ["preparedPlayback": json]]))
        }
    }

    private func lockDuringPlayback(_ session: LockedSession) async throws -> PreparedStream {
        changes.episodeOwner = "A"
        player.prepared.configure(endpoint: session.endpoint, token: session.token(expiry: 1100),
                                  owner: "A", readSession: { session.item() }, now: { session.now }) { request in
            try await session.respond(request)
        }
        player.load(episode("one"), at: 0, play: true)
        _ = try await waitForLoad(standard, count: 1)
        _ = try play(standard, to: 39)
        player.enterBackground()
        session.now = 1200
        return try XCTUnwrap(standard.loadedSources.last?.prepared)
    }

    func testLockedRangeRefreshesExpiredCognitoAccessAndStaysOnTheSameRecording() async throws {
        let session = LockedSession()
        let stream = try await lockDuringPlayback(session)
        let bytes = try await stream.read(2..<6)
        XCTAssertEqual(bytes, Data([2, 3, 4, 5]))
        XCTAssertEqual(session.renewals, 1)
        XCTAssertEqual(session.grants, 2)
        XCTAssertEqual(standard.loadedGenerations.count, 1)
    }

    func testChangingAccountWhileLockedDiscardsTheOldRenewalBeforeRequestingAGrant() async throws {
        let session = LockedSession()
        let stream = try await lockDuringPlayback(session)
        session.duringRefresh = { [self] in
            player.prepared.lookup = nil
            player.stop()
            changes.episodeOwner = "B"
        }
        do {
            _ = try await stream.read(2..<6)
            XCTFail("The old account must not read any bytes")
        } catch {
            XCTAssertEqual(session.renewals, 1)
            XCTAssertEqual(session.grants, 1)
            XCTAssertEqual(session.ranges, 0)
        }
    }

    func testOverlappingLockedRangesShareOneCognitoRefresh() async throws {
        let session = LockedSession()
        let stream = try await lockDuringPlayback(session)
        let started = expectation(description: "Cognito is refreshing")
        session.suspendNextRefresh = true
        session.duringRefresh = { started.fulfill() }
        let first = Task { try await stream.read(2..<6) }
        await fulfillment(of: [started], timeout: 3)
        let overlapping = expectation(description: "Both ranges need access")
        session.didRead = { overlapping.fulfill() }
        let second = Task { try await stream.read(2..<6) }
        await fulfillment(of: [overlapping], timeout: 3)
        session.didRead = nil
        try XCTUnwrap(session.suspended).resume()
        let bytes = try await [first.value, second.value]
        XCTAssertEqual(bytes, [Data([2, 3, 4, 5]), Data([2, 3, 4, 5])])
        XCTAssertEqual(session.renewals, 1)
    }

    func testClearingKeychainWhileCognitoRespondsCannotRestoreAccess() async throws {
        let session = LockedSession()
        let stream = try await lockDuringPlayback(session)
        session.duringRefresh = { [weak session] in session?.signedOut = true }
        do {
            _ = try await stream.read(2..<6)
            XCTFail("Sign-out has already removed the credential")
        } catch {
            XCTAssertEqual(session.renewals, 1)
            XCTAssertEqual(session.grants, 1)
            XCTAssertEqual(session.ranges, 0)
        }
    }

    func testRevokedLoginStopsLockedRenewalEvenWhenThePlayerRetries() async throws {
        let session = LockedSession()
        let stream = try await lockDuringPlayback(session)
        session.revoked = true
        for _ in 0..<2 {
            do {
                _ = try await stream.read(2..<6)
                XCTFail("A revoked login must return no private audio")
            } catch {
                XCTAssertEqual((error as? URLError)?.code, .userAuthenticationRequired)
            }
        }
        XCTAssertEqual(session.renewals, 1)
        XCTAssertEqual(session.grants, 1)
        XCTAssertEqual(session.ranges, 0)
    }

    func testLockedPlayerReusesAmplifysNewerAccessForTheSameLogin() async throws {
        let session = LockedSession()
        let stream = try await lockDuringPlayback(session)
        session.savedExpiry = 5000
        let bytes = try await stream.read(2..<6)
        XCTAssertEqual(bytes, Data([2, 3, 4, 5]))
        XCTAssertEqual(session.renewals, 0)
    }

    func testReplacementListenerCannotUseAStillFreshRangeFromThePreviousSession() async throws {
        let session = LockedSession()
        let stream = try await lockDuringPlayback(session)
        _ = try await stream.read(2..<6)
        player.prepared.lookup = nil
        player.stop()
        changes.episodeOwner = "B"
        do {
            _ = try await stream.read(2..<6)
            XCTFail("The outgoing stream cannot outlive its account")
        } catch {
            XCTAssertEqual(session.ranges, 1)
        }
    }

    func testConcurrentForegroundRefreshKeepsThePinnedStreamPlaying() async throws {
        let session = LockedSession()
        let stream = try await lockDuringPlayback(session)
        session.duringRefresh = { [weak session, weak self] in
            guard let session, let self else { return }
            session.savedExpiry = 5000
            player.prepared.configure(endpoint: session.endpoint, token: session.token(expiry: 5000),
                                      owner: "A", readSession: { session.item() }, now: { session.now }) { request in
                try await session.respond(request)
            }
        }
        let bytes = try await stream.read(2..<6)
        XCTAssertEqual(bytes, Data([2, 3, 4, 5]))
        XCTAssertEqual(session.renewals, 1)
        XCTAssertEqual(session.grants, 2)
    }

    func testFreshCognitoAccessCannotOverrideRevokedPilotEligibility() async throws {
        let session = LockedSession()
        let stream = try await lockDuringPlayback(session)
        session.denyGrant = true
        do {
            _ = try await stream.read(2..<6)
            XCTFail("Every new grant requires server authorization")
        } catch {
            XCTAssertEqual(session.renewals, 1)
            XCTAssertEqual(session.grants, 2)
            XCTAssertEqual(session.ranges, 0)
        }
    }

    func testKeychainFromAnotherListenerCannotRenewTheLockedRecording() async throws {
        let session = LockedSession()
        let stream = try await lockDuringPlayback(session)
        session.savedOwner = "B"
        do {
            _ = try await stream.read(2..<6)
            XCTFail("A different subject cannot renew the recording")
        } catch {
            XCTAssertEqual(session.renewals, 0)
            XCTAssertEqual(session.grants, 1)
            XCTAssertEqual(session.ranges, 0)
        }
    }

    func testRemovedLoginCannotMintMoreGrantsWithTheCachedNativeAccessToken() async throws {
        let session = LockedSession()
        let stream = try await lockDuringPlayback(session)
        _ = try await stream.read(2..<6)
        session.signedOut = true
        do {
            try await stream.refresh()
            XCTFail("The cached token cannot survive sign-out")
        } catch {
            XCTAssertEqual(session.renewals, 1)
            XCTAssertEqual(session.grants, 2)
        }
    }

    func testPreparedInterruptionRetriesPinnedThenOffersPublisherFromZeroWithoutLosingPlace() async throws {
        changes.episodeOwner = "A"
        let available = grant()
        var pins: [PreparedManifest] = []
        player.prepared.lookup = { _, pin in
            if let pin { pins.append(pin) }
            return available
        }
        player.load(episode("one"), at: 23, play: true, following: [episode("two")])
        _ = try await waitForLoad(standard, count: 1)
        let generation = try play(standard, to: 39)
        standard.currentTime = 0
        standard.callbacks.onFailed?(generation, URLError(.networkConnectionLost), Date())
        let retry = try await waitForLoad(standard, count: 2)
        XCTAssertEqual(pins, [available.manifest])
        XCTAssertEqual(standard.loadedSources.last?.prepared?.manifest, available.manifest)
        XCTAssertEqual(standard.loadedPositions.last, 39)
        standard.callbacks.onFailed?(retry, URLError(.fileDoesNotExist), Date())
        standard.callbacks.onEnded?(retry, Date())
        let state = try XCTUnwrap(player.state["loaded"] as? [String: Any])
        XCTAssertEqual(state["status"] as? String, "failed")
        XCTAssertEqual(state["offerPublisher"] as? Bool, true)
        XCTAssertEqual(state["position"] as? Double, 39)
        XCTAssertEqual(standard.loadedSources.count, 2)
        player.playPublisher()
        XCTAssertEqual(standard.loadedSources.last?.url, episode("one").url)
        XCTAssertNil(standard.loadedSources.last?.prepared)
        XCTAssertEqual(standard.loadedPositions.last, 0)
        player.enterBackground()
        XCTAssertEqual(try journal("sequence").last?["position"] as? Double, 39)
        let failed = try XCTUnwrap(standard.loadedGenerations.last)
        standard.callbacks.onFailed?(failed, URLError(.fileDoesNotExist), Date())
        standard.callbacks.onEnded?(failed, Date())
        XCTAssertEqual(try journal("sequence").last?["position"] as? Double, 39)
        XCTAssertTrue(try journal("finished").isEmpty)
        XCTAssertEqual(player.loadedId, "one")
    }

    func testMissingPreparedBytesBeforePlaybackPreserveOriginalResumeAndDropManifest() async throws {
        changes.episodeOwner = "A"
        let available = grant()
        player.prepared.lookup = { _, _ in available }
        player.load(episode("one"), at: 100, play: true)
        let generation = try await waitForLoad(standard, count: 1)
        standard.isReady = true
        standard.duration = 90
        standard.deferSeeks = true
        standard.callbacks.onReady?(generation, PlaybackEngineReadyInfo(duration: 90), Date())
        standard.callbacks.onFailed?(generation, URLError(.fileDoesNotExist), Date())
        XCTAssertEqual(standard.loadedSources.last?.url, episode("one").url)
        XCTAssertNil(standard.loadedSources.last?.prepared)
        XCTAssertEqual(standard.loadedPositions.last, 100)
        let publisher = try XCTUnwrap(standard.loadedGenerations.last)
        standard.callbacks.onFailed?(publisher, URLError(.fileDoesNotExist), Date())
        standard.callbacks.onEnded?(publisher, Date())
        player.stop()
        XCTAssertTrue(try changes.read(owner: "A").isEmpty)
    }

    func testAnIneligibleListenerOfTheSameShowCannotInheritALateGrant() async throws {
        changes.episodeOwner = "A"
        var pending: CheckedContinuation<PreparedGrant?, Never>?
        let started = expectation(description: "Initial grant requested")
        let returned = expectation(description: "Old request returned")
        player.prepared.lookup = { _, _ in
            let reply = await withCheckedContinuation { pending = $0; started.fulfill() }
            returned.fulfill()
            return reply
        }
        player.load(episode("one"), at: 30, play: true)
        await fulfillment(of: [started], timeout: 3)
        player.prepared.lookup = nil
        player.stop()
        changes.episodeOwner = "B"
        player.load(episode("one"), at: 7, play: true)
        try XCTUnwrap(pending).resume(returning: grant())
        await fulfillment(of: [returned], timeout: 3)
        XCTAssertEqual(standard.loadedSources.map(\.url), [try XCTUnwrap(episode("one").url)])
        XCTAssertNil(standard.loadedSources.last?.prepared)
        XCTAssertEqual(standard.loadedPositions, [7])
        XCTAssertTrue(try changes.read(owner: "B").isEmpty)
    }

    func testFailureAfterSoundStartsButBeforeFirstTickCannotSilentlySwitchVersions() async throws {
        changes.episodeOwner = "A"
        let available = grant()
        player.prepared.lookup = { _, _ in available }
        player.load(episode("one"), at: 0, play: true)
        let first = try await waitForLoad(standard, count: 1)
        standard.isReady = true
        standard.callbacks.onReady?(first, PlaybackEngineReadyInfo(duration: 90), Date())
        standard.callbacks.onStatusChanged?(first, .playing, false, false, Date())
        standard.callbacks.onFailed?(first, URLError(.networkConnectionLost), Date())
        _ = try await waitForLoad(standard, count: 2)
        XCTAssertEqual(standard.loadedSources.last?.prepared?.manifest, available.manifest)
        XCTAssertTrue(try journal("finished").isEmpty)
    }

    private func book(_ id: String) -> CatalogBook {
        CatalogBook(id: id, title: "Volume \(id)", author: "Alex Lake", duration: 3660,
                    edition: "", format: "M4B", supported: true)
    }

    private func openBook(_ id: String) async throws -> Int {
        let count = standard.loadedGenerations.count
        player.loadBook(book(id), owner: "A", speed: 1.25)
        for _ in 0..<100 where standard.loadedGenerations.count == count {
            try await Task.sleep(for: .milliseconds(5))
        }
        let generation = try XCTUnwrap(standard.loadedGenerations.last)
        XCTAssertGreaterThan(standard.loadedGenerations.count, count)
        standard.isReady = true
        standard.duration = 3662
        standard.callbacks.onReady?(generation, PlaybackEngineReadyInfo(duration: 3662), Date())
        return generation
    }

    func testPlayingPauseAndPausedSeekDriveCheckpointsWithoutAnIdleTimer() throws {
        changes.episodeOwner = "A"
        XCTAssertNil(player.storedPlace.schedule)
        player.load(episode("one"), at: 0, play: true)
        let generation = try play(standard, to: 10)
        standard.callbacks.onStatusChanged?(generation, .playing, false, false, Date())
        XCTAssertEqual(player.storedPlace.schedule, .episode)
        player.storedPlace.tick()
        XCTAssertEqual(try journal("position").last?["position"] as? Double, 10)
        player.pause(by: "listener")
        XCTAssertNil(player.storedPlace.schedule)
        player.seek(to: 53)
        XCTAssertEqual(player.storedPlace.schedule, .pending)
        player.storedPlace.tick()
        XCTAssertEqual(try journal("position").last?["position"] as? Double, 53)
        XCTAssertNil(player.storedPlace.schedule)
        player.adopt(17)
        XCTAssertNil(player.storedPlace.schedule)
        player.stop()
        XCTAssertNil(player.storedPlace.schedule)
        XCTAssertEqual(try journal("position").last?["position"] as? Double, 53)
    }

    func testOneCheckpointTimerRestsAtIdleAndStillSavesAPausedMove() throws {
        final class Events {
            var recording: PlayedRecording?
            var place = Place(at: 0)
            var logTicks = 0
        }
        let events = Events()
        changes.episodeOwner = "A"
        let storage = StoredPlace(changes: changes, log: PlaybackLog(), owner: .init(
            recording: { events.recording }, isInOrder: { false }, isAtEnd: { false },
            noteStatus: { events.logTicks += 1 }, takeChange: { events.place.takeChange() }
        ))
        XCTAssertNil(storage.schedule)
        events.recording = .episode(episode("one"))
        storage.follow(playing: true, pending: false)
        XCTAssertEqual(storage.schedule?.seconds, 5)
        for step in 1...12 {
            events.place.played(to: Double(step * 5))
            storage.follow(playing: true, pending: events.place.hasChange)
            storage.tick()
            XCTAssertEqual(try journal("position").last?["position"] as? Double, Double(step * 5))
            XCTAssertEqual(events.logTicks, step / 2)
        }
        storage.follow(playing: false, pending: events.place.hasChange)
        XCTAssertNil(storage.schedule)
        let move = events.place.move(to: 15)
        XCTAssertTrue(events.place.arrived(move))
        storage.follow(playing: false, pending: events.place.hasChange)
        XCTAssertEqual(storage.schedule, .pending)
        storage.tick()
        XCTAssertEqual(try journal("position").last?["position"] as? Double, 15)
        XCTAssertNil(storage.schedule)
        events.recording = .book(BookPlayback(book("another"), owner: "A"))
        storage.follow(playing: true, pending: false)
        XCTAssertEqual(storage.schedule?.seconds, 10)
        storage.tick()
        XCTAssertTrue(try journal("book").isEmpty)
        XCTAssertEqual(events.logTicks, 7)
        storage.follow(playing: false, pending: false)
        XCTAssertNil(storage.schedule)
    }

    func testBookCheckpointsEveryMinuteOfListeningRegardlessOfSpeedWithoutAPage() async throws {
        let generation = try await openBook("one")
        player.lockScreen.use(.play)
        func tick(_ seconds: Double) {
            elapsed = seconds
            standard.currentTime = seconds * 1.25
            standard.callbacks.onPeriodicPosition?(generation, standard.currentTime)
        }
        tick(59)
        XCTAssertTrue(try changes.read(owner: "A").isEmpty)
        tick(60)
        tick(119)
        XCTAssertEqual(try changes.read(owner: "A").compactMap { $0["position"] as? Double }, [75])
        tick(120)
        let restarted = StoredChanges(file: file) { _, _ in XCTFail("Read failed") }
        let saved = try restarted.read(owner: "A")
        XCTAssertEqual(saved.compactMap { $0["position"] as? Double }, [75, 150])
        XCTAssertEqual(saved.compactMap { $0["finished"] as? Bool }, [false, false])
    }

    func testBookSavesImmediatelyOnPauseInterruptionBackgroundSwitchAndDisconnect() async throws {
        _ = try await openBook("one")
        player.play(by: "app")
        standard.currentTime = 3.25
        player.pause(by: "app")
        player.play(by: "app")
        standard.currentTime = 4
        player.session.tell(.interrupted(isClear: true), Date())
        player.session.tell(.resumeRecommended(true), Date())
        standard.currentTime = 5
        player.enterBackground()
        standard.currentTime = 6
        _ = try await openBook("two")
        player.play(by: "app")
        standard.currentTime = 8
        player.stop()
        let saved = try changes.read(owner: "A")
        XCTAssertEqual(saved.compactMap { $0["position"] as? Double }, [3.25, 4, 5, 6, 8])
        XCTAssertEqual(saved.compactMap { $0["bookId"] as? String }, ["one", "one", "one", "one", "two"])
    }

    func testReopensPausedAtNewestSuccessfulSeekIncludingZeroAndKeepsLastHeardDuringCancellation() async throws {
        _ = try await openBook("one")
        player.seek(to: 1800)
        player.seek(to: 700.25)
        player.stop()
        _ = try await openBook("one")
        XCTAssertEqual(standard.loadedPositions.last, 700.25)
        XCTAssertEqual(standard.transportStatus, .paused)
        player.play(by: "app")
        standard.currentTime = 702
        standard.deferSeeks = true
        player.seek(to: 900)
        player.seek(to: 1100)
        standard.finishSeek(success: true)
        standard.finishSeek(success: false)
        player.stop()
        XCTAssertEqual(try changes.read(owner: "A").compactMap { $0["position"] as? Double }, [1800, 700.25, 702])
        standard.deferSeeks = false
        _ = try await openBook("one")
        XCTAssertEqual(standard.loadedPositions.last, 702)
        player.seek(to: 0)
        player.stop()
        _ = try await openBook("one")
        XCTAssertEqual(standard.loadedPositions.last, 0)
        XCTAssertEqual(try changes.read(owner: "A").compactMap { $0["position"] as? Double }, [1800, 700.25, 702, 0])
    }

    func testLosingASeekReturnsToTheCachedFinishWithoutSavingItAsANewSeek() async throws {
        let finish = StoredChanges.BookState(bookId: "one", position: 3662, finished: true,
                                              at: Int(Date().timeIntervalSince1970 * 1000) + 60_000)
        try changes.reconcile(owner: "A", states: [finish], answering: nil)
        _ = try await openBook("one")
        player.seek(to: 100)
        let pending = try XCTUnwrap(try changes.read(owner: "A").last?["id"] as? String)
        for state in try changes.reconcile(owner: "A", states: [finish], answering: pending) {
            player.adoptBook(state, owner: "A")
        }
        XCTAssertEqual(standard.currentTime, 3662)
        XCTAssertEqual((player.state["loaded"] as? [String: Any])?["bookFinished"] as? Bool, true)
        player.stop()
        XCTAssertEqual(try changes.read(owner: "A").count, 1)
        XCTAssertEqual(try changes.read(owner: "A").first?["synced"] as? Bool, true)
    }

    func testNaturalEndSurvivesReloadAndOnlyASuccessfulReplayClearsIt() async throws {
        let generation = try await openBook("one")
        player.play(by: "app")
        standard.currentTime = 3662
        standard.callbacks.onEnded?(generation, Date())
        player.stop()
        _ = try await openBook("one")
        let paused = player.state["loaded"] as? [String: Any]
        XCTAssertEqual(paused?["bookFinished"] as? Bool, true)
        XCTAssertEqual(try changes.read(owner: "A").compactMap { $0["finished"] as? Bool }, [true])
        standard.deferSeeks = true
        player.lockScreen.use(.play)
        XCTAssertEqual(try changes.read(owner: "A").last?["finished"] as? Bool, true)
        XCTAssertEqual(standard.transportStatus, .paused)
        standard.finishSeek(success: true)
        XCTAssertEqual(standard.currentTime, 0)
        XCTAssertEqual(standard.transportStatus, .playing)
        XCTAssertEqual(try changes.read(owner: "A").compactMap { $0["finished"] as? Bool }, [true, false])
        XCTAssertEqual(try changes.read(owner: "A").last?["position"] as? Double, 0)
    }

    func testRetryAfterUnreadableChangesLoadsTheExistingPlaceInsteadOfStartingOver() async throws {
        let before = StoredChanges(file: file) { _, _ in XCTFail("Save failed") }
        before.addBook("one", owner: "A", position: 1200, finished: false, at: Date())
        try FileManager.default.setAttributes([.posixPermissions: 0], ofItemAtPath: file.path)
        changes = StoredChanges(file: file) { _, _ in }
        player.loadBook(book("one"), owner: "A", speed: 1.25)
        XCTAssertEqual((player.state["loaded"] as? [String: Any])?["status"] as? String, "failed")
        try FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: file.path)
        player.play(by: "app")
        for _ in 0..<100 where !standard.hasLoadedMedia {
            try await Task.sleep(for: .milliseconds(5))
        }
        XCTAssertEqual(standard.loadedPositions.last, 1200)
    }

    func testOnlyRepeatedEventsOmitMediaAndAReplacementNeedsANewKey() throws {
        player.load(episode("one"), at: 0, play: true, following: [episode("two")])
        let full = player.report(knownMedia: nil)
        let key = try XCTUnwrap(full["mediaKey"] as? String)
        XCTAssertNotNil((full["loaded"] as? [String: Any])?["episode"])
        _ = try play(standard, to: 12.125)
        let tick = player.report(knownMedia: key)
        let playback = try XCTUnwrap(tick["playback"] as? [String: Any])
        XCTAssertNil(tick["loaded"])
        XCTAssertNil(playback["episode"])
        XCTAssertEqual(playback["status"] as? String, "playing")
        XCTAssertEqual(playback["position"] as? Double, 12.125)
        XCTAssertEqual(playback["sequenceNext"] as? String, "two")
        XCTAssertNotNil((player.state["loaded"] as? [String: Any])?["episode"])
        player.next(by: "remote")
        let next = player.report(knownMedia: key)
        XCTAssertNotEqual(next["mediaKey"] as? String, key)
        let loaded = try XCTUnwrap(next["loaded"] as? [String: Any])
        XCTAssertEqual((loaded["episode"] as? [String: Any])?["id"] as? String, "two")
    }

    func testReportsCatalogChaptersInPlaybackOrderWithinTheActualRecording() async throws {
        let server = RecordingServer()
        server.chapters = #"""
        [{"start":10,"title":"  Across the bay  ","end":11},null,{"start":"invalid"},false,
         {"start":-1},{"start":0,"title":"009"},{"start":10,"title":"Duplicate"},
         {"start":120,"title":7},{"start":200.5,"title":" "},{"start":3662},{"start":4000},{"start":3661}]
        """#
        let (shelf, id) = try await server.connect()
        catalogStream = try await shelf.stream(id: id, owner: "first")
        _ = try await openBook(id)
        let loaded = try XCTUnwrap(player.state["loaded"] as? [String: Any])
        let chapters = try XCTUnwrap(loaded["chapters"] as? [[String: Any]])
        XCTAssertEqual(chapters.compactMap { $0["start"] as? Double }, [0, 10, 120, 200.5, 3661])
        XCTAssertEqual(chapters.compactMap { $0["title"] as? String },
                       ["Chapter 1", "Across the bay", "Chapter 3", "Chapter 4", "Chapter 5"])
    }

    // book.m4b: ffmpeg AAC silence at 8 kHz, mono. A ten-second opening, then
    // nineteen one-second chapters, titled 091 through 110 in ffmetadata.
    func testUnusableCatalogFallsBackToThePlayingAssetsTwentyEmbeddedChapters() async throws {
        let server = RecordingServer()
        server.chapters = #"[{"start":-1},{"start":3662},{"start":"bad"}]"#
        let (shelf, id) = try await server.connect()
        catalogStream = try await shelf.stream(id: id, owner: "first")
        standard.chapterAsset = AVURLAsset(url: try SyntheticAudioFixtures.resource("book.m4b"))
        _ = try await openBook(id)
        func reported() -> [[String: Any]]? {
            (player.state["loaded"] as? [String: Any])?["chapters"] as? [[String: Any]]
        }
        for _ in 0..<200 where reported() == nil {
            try await Task.sleep(for: .milliseconds(10))
        }
        let chapters = try XCTUnwrap(reported())
        let starts = chapters.compactMap { $0["start"] as? Double }
        XCTAssertEqual(starts.count, 20)
        for (start, expected) in zip(starts, [0] + Array(10...28)) {
            XCTAssertEqual(start, Double(expected), accuracy: 0.001)
        }
        XCTAssertEqual(chapters.compactMap { $0["title"] as? String }, (1...20).map { "Chapter \($0)" })
    }

    func testCatalogTakesPrecedenceWhenThePlayerLearnsTheTrueDuration() async throws {
        let server = RecordingServer()
        server.chapters = #"[{"start":0,"title":"Prologue"},{"start":3700,"title":"Departure"}]"#
        let (shelf, id) = try await server.connect()
        catalogStream = try await shelf.stream(id: id, owner: "first")
        standard.chapterAsset = AVURLAsset(url: try SyntheticAudioFixtures.resource("book.m4b"))
        let generation = try await openBook(id)
        let previous = try XCTUnwrap(player.state["mediaKey"] as? String)
        standard.callbacks.onDurationChanged?(generation, 4000)
        let changed = player.report(knownMedia: previous)
        let key = try XCTUnwrap(changed["mediaKey"] as? String)
        XCTAssertNotEqual(previous, key)
        let tick = try XCTUnwrap(player.report(knownMedia: key)["playback"] as? [String: Any])
        XCTAssertNil(tick["book"])
        XCTAssertNil(tick["chapters"])
        let loaded = try XCTUnwrap(changed["loaded"] as? [String: Any])
        let chapters = try XCTUnwrap(loaded["chapters"] as? [[String: Any]])
        XCTAssertEqual(chapters.compactMap { $0["title"] as? String }, ["Prologue", "Departure"])
    }

    func testRemotePlaybackOfBookLeavesPodcastAndQueueIntact() async throws {
        player.setQueue([.init(item: episode("next"), position: 7)], known: [])
        player.setAudioEffects(voiceBoost: true, smartSpeed: true)
        player.setSpeed(1.8)
        player.load(episode("first"), at: 0, play: true)
        custom.currentTime = 121
        let generation = try await openBook("one")
        XCTAssertEqual(try changes.read().first?["position"] as? Double, 121)
        XCTAssertFalse(custom.isRateNonZero)
        XCTAssertNotNil(standard.loadedSources.last?.book)
        XCTAssertEqual(standard.lastEffects, PlaybackEngineEffects())
        let remote = player.lockScreen
        XCTAssertEqual(remote.now?.title, "Volume one")
        XCTAssertEqual(remote.cover, "one")
        XCTAssertEqual(remote.now?.podcast, "Alex Lake")
        XCTAssertEqual(remote.now?.duration, 3662)
        XCTAssertEqual(remote.now?.rate, 0)
        XCTAssertFalse(remote.hasNext)
        remote.use(.play)
        XCTAssertEqual(remote.now?.rate, 1.25)
        player.setSkips(back: 10, forward: 60)
        remote.use(.seek(to: 3500))
        remote.use(.skipForward(offered: 30))
        remote.use(.skipBack(offered: 15))
        XCTAssertEqual(remote.now?.position, 3550)
        XCTAssertNil(standard.prefetchedToken)
        remote.use(.next)
        XCTAssertEqual(remote.now?.title, "Volume one")
        remote.use(.pause)
        XCTAssertEqual(remote.now?.rate, 0)
        remote.use(.play)
        standard.currentTime = 3662
        standard.callbacks.onEnded?(generation, Date())
        XCTAssertEqual(remote.now?.rate, 0)
        XCTAssertEqual(player.state["queued"] as? Int, 1)
        XCTAssertEqual(try changes.read().count, 1)
        player.load(episode("first"), at: 121, play: true)
        XCTAssertEqual(custom.lastBaseSpeed, 1.8)
        XCTAssertEqual(custom.lastEffects, PlaybackEngineEffects(voiceBoost: true, smartSpeed: true))
        XCTAssertTrue(remote.hasNext)
        remote.use(.next)
        XCTAssertEqual(remote.now?.title, "next")
        XCTAssertEqual(player.state["queued"] as? Int, 0)
    }

    func testOnlySuccessfulAbsoluteBookSeeksReachListeningChangesEvenWhileInterrupted() async throws {
        player.setQueue([.init(item: episode("next"), position: 0)], known: [])
        _ = try await openBook("one")
        let remote = player.lockScreen
        let session = player.session
        session.tell(.interrupted(isClear: true), Date())
        session.tell(.resumeRecommended(true), Date())
        XCTAssertEqual(remote.now?.rate, 0)
        XCTAssertTrue(try changes.read(owner: "A").isEmpty)
        standard.deferSeeks = true
        remote.use(.seek(to: 1234))
        remote.use(.seek(to: 456))
        XCTAssertTrue(try changes.read(owner: "A").isEmpty)
        standard.finishSeek(success: false)
        XCTAssertTrue(try changes.read(owner: "A").isEmpty)
        standard.finishSeek(success: true)
        XCTAssertEqual(try changes.read(owner: "A").compactMap { $0["position"] as? Double }, [456])
        XCTAssertEqual(try changes.read(owner: "A").first?["bookId"] as? String, "one")
        XCTAssertEqual(remote.now?.duration, 3662)
        XCTAssertEqual(try changes.read(owner: "A").first?["finished"] as? Bool, false)
        let report = player.state["loaded"] as? [String: Any]
        XCTAssertEqual(report?["position"] as? Double, 456)
        remote.use(.seek(to: 2000))
        standard.finishSeek(success: false)
        XCTAssertEqual(remote.now?.position, 456)
        remote.use(.play)
        session.tell(.interrupted(isClear: true), Date())
        XCTAssertEqual(remote.now?.rate, 0)
        session.tell(.resumeRecommended(true), Date())
        XCTAssertEqual(remote.now?.rate, 1.25)
        session.tell(.outputDisconnected, Date())
        session.tell(.resumeRecommended(true), Date())
        XCTAssertEqual(remote.now?.rate, 0)
        XCTAssertEqual(try changes.read(owner: "A").compactMap { $0["position"] as? Double }, [456])
        XCTAssertEqual(player.state["queued"] as? Int, 1)
    }

    func testExpiredStreamAndStaleCallbacksCannotAdvanceOrRewindAReplacement() async throws {
        player.setQueue([.init(item: episode("next"), position: 7)], known: [])
        let old = try await openBook("old")
        let remote = player.lockScreen
        remote.use(.play)
        standard.deferSeeks = true
        remote.use(.seek(to: 2100))
        player.loadBook(book("abandoned"), owner: "A", speed: 1)
        let current = try await openBook("current")
        standard.finishSeek(success: false)
        standard.callbacks.onFailed?(old, BookStreamError.network, Date())
        standard.callbacks.onEnded?(old, Date())
        XCTAssertEqual(remote.now?.title, "Volume current")
        XCTAssertEqual(remote.now?.position, 0)
        XCTAssertEqual(remote.now?.rate, 0)
        standard.deferSeeks = false
        remote.use(.play)
        remote.use(.seek(to: 1500))
        standard.deferSeeks = true
        remote.use(.seek(to: 3100))
        standard.callbacks.onFailed?(current, BookStreamError.reconnect, Date())
        standard.finishSeek(success: false)
        let report = player.state["loaded"] as? [String: Any]
        XCTAssertEqual(report?["status"] as? String, "failed")
        XCTAssertEqual(report?["bookProblem"] as? String, "expired")
        XCTAssertEqual(report?["position"] as? Double, 1500)
        remote.use(.next)
        XCTAssertEqual(player.state["queued"] as? Int, 1)
        XCTAssertEqual(player.state["finishedOrTaken"] as? Int, 0)
        XCTAssertTrue(try changes.read().isEmpty)
        remote.use(.play)
        for _ in 0..<100 where !standard.hasLoadedMedia {
            try await Task.sleep(for: .milliseconds(5))
        }
        XCTAssertEqual(standard.loadedPositions.last, 1500)
        player.stop()
        XCTAssertNil(remote.now)
        XCTAssertNil(remote.cover)
    }

    func testDisconnectingABookRestoresPodcastPreferencesBeforeAnotherLoad() async throws {
        player.setSpeed(2)
        player.setAudioEffects(voiceBoost: true, smartSpeed: true)
        _ = try await openBook("one")
        player.lockScreen.use(.play)
        player.stop()
        player.load(episode("podcast"), at: 0, play: true)
        XCTAssertEqual(player.lockScreen.now?.speed, 2)
        XCTAssertEqual(custom.transportStatus, .playing)
        XCTAssertTrue(custom.lastEffects.voiceBoost)
    }

    func testEarlySeekWhileOpeningAndShortEndStayOnTheBook() async throws {
        player.setQueue([.init(item: episode("next"), position: 7)], known: [])
        player.loadBook(book("one"), owner: "A", speed: 1)
        player.seek(to: 0)
        player.play(by: "app")
        for _ in 0..<100 where !standard.hasLoadedMedia {
            try await Task.sleep(for: .milliseconds(5))
        }
        let generation = try XCTUnwrap(standard.loadedGenerations.last)
        standard.isReady = true
        standard.duration = 0.2
        standard.callbacks.onReady?(generation, PlaybackEngineReadyInfo(duration: 0.2), Date())
        XCTAssertEqual(standard.transportStatus, .playing)
        XCTAssertEqual(try changes.read(owner: "A").first?["finished"] as? Bool, false)
        standard.currentTime = 0.2
        standard.callbacks.onEnded?(generation, Date())
        XCTAssertEqual(player.lockScreen.now?.rate, 0)
        XCTAssertEqual(try changes.read(owner: "A").last?["finished"] as? Bool, true)
        XCTAssertEqual(try changes.read(owner: "A").last?["position"] as? Double, 0.2)
        XCTAssertEqual(player.state["queued"] as? Int, 1)
    }

    func testSeekingToTheEndWhilePlayingCannotFinishTheBook() async throws {
        let generation = try await openBook("one")
        player.lockScreen.use(.play)
        player.lockScreen.use(.seek(to: 3662))
        standard.callbacks.onEnded?(generation, Date())
        XCTAssertEqual(try changes.read(owner: "A").compactMap { $0["finished"] as? Bool }, [false])
        XCTAssertEqual(player.lockScreen.now?.rate, 0)
    }

    func testPausedSeekToEndIsNotNaturalCompletion() async throws {
        let generation = try await openBook("one")
        player.lockScreen.use(.seek(to: 4000))
        standard.callbacks.onEnded?(generation, Date())
        XCTAssertEqual(try changes.read(owner: "A").compactMap { $0["finished"] as? Bool }, [false])
        XCTAssertEqual(player.lockScreen.now?.position, 3662)
        XCTAssertEqual(player.lockScreen.now?.rate, 0)
    }

    func testFailedPausedLoadDiscardsPrefetchAndIgnoresLateEpisodeEnd() async throws {
        player.setQueue([.init(item: episode("next"), position: 7)], known: [])
        player.load(episode("first"), at: 0, play: true)
        let generation = try XCTUnwrap(standard.loadedGenerations.last)
        standard.isReady = true
        standard.duration = 50
        standard.callbacks.onReady?(generation, PlaybackEngineReadyInfo(duration: 50), Date())
        standard.currentTime = 48
        standard.callbacks.onPeriodicPosition?(generation, 48)
        standard.currentTime = 49
        standard.callbacks.onPeriodicPosition?(generation, 49)
        XCTAssertNotNil(standard.prefetchedToken)
        let oldEnd = Date()
        for (id, expected) in [("unreachable", "unavailable"), ("unsupported", "unsupported")] {
            player.loadBook(book(id), owner: "A", speed: 1)
            standard.callbacks.onEnded?(generation, oldEnd)
            for _ in 0..<100 {
                if (player.state["loaded"] as? [String: Any])?["status"] as? String == "failed" { break }
                try await Task.sleep(for: .milliseconds(5))
            }
            let report = player.state["loaded"] as? [String: Any]
            XCTAssertEqual(report?["status"] as? String, "failed")
            XCTAssertEqual(report?["bookProblem"] as? String, expected)
            XCTAssertNil(standard.prefetchedToken)
            XCTAssertEqual(player.state["queued"] as? Int, 1)
            XCTAssertEqual(player.state["finishedOrTaken"] as? Int, 0)
            XCTAssertEqual(try changes.read().first?["position"] as? Double, 49)
        }
    }
}

extension QueuePlayerTests {
    func testLockedNetworkFailureAfterBothHTTPAttemptsReloadsAtTheLastConfirmedPlace() async throws {
        let server = RecordingServer()
        let attempts = expectation(description: "Both byte requests lost the connection")
        attempts.expectedFulfillmentCount = 2
        server.respond = { call in
            attempts.fulfill()
            call.client?.urlProtocol(call, didFailWithError: URLError(.networkConnectionLost))
        }
        let (shelf, id) = try await server.connect()
        catalogStream = try await shelf.stream(id: id, owner: "first")
        player.setQueue([.init(item: episode("next"), position: 7)], known: [])
        let generation = try await openBook(id)
        let remote = player.lockScreen
        remote.use(.play)
        standard.currentTime = 187.5
        standard.callbacks.onPeriodicPosition?(generation, 187.5)
        player.enterBackground()
        standard.deferSeeks = true
        remote.use(.seek(to: 2500))
        let source = try XCTUnwrap(standard.loadedSources.last?.book)
        do {
            _ = try await source.read(100..<110)
            XCTFail("Delivered unavailable bytes")
        } catch {
            XCTAssertEqual(error as? BookStreamError, .network)
            standard.callbacks.onFailed?(generation, error, Date())
        }
        await fulfillment(of: [attempts], timeout: 2)
        standard.finishSeek(success: false)
        standard.deferSeeks = false
        XCTAssertEqual((player.state["loaded"] as? [String: Any])?["status"] as? String, "waiting")
        for _ in 0..<100 where standard.loadedGenerations.last == generation {
            try await Task.sleep(for: .milliseconds(20))
        }
        let retry = try XCTUnwrap(standard.loadedGenerations.last)
        XCTAssertNotEqual(retry, generation)
        XCTAssertEqual(standard.loadedPositions.last, 187.5)
        standard.isReady = true
        standard.callbacks.onReady?(retry, PlaybackEngineReadyInfo(duration: 3662), Date())
        XCTAssertEqual(standard.transportStatus, .playing)
        XCTAssertEqual(remote.now?.position, 187.5)
        XCTAssertEqual(player.state["queued"] as? Int, 1)
        XCTAssertEqual(player.state["finishedOrTaken"] as? Int, 0)
    }
}

extension QueuePlayerTests {
    func testBookPathChangesRetryImmediatelyButEventuallyOfferRetryAndNeverAdvance() async throws {
        player.setQueue([.init(item: episode("next"), position: 7)], known: [])
        var generation = try await openBook("one")
        player.lockScreen.use(.play)
        for attempt in 1...4 {
            standard.callbacks.onFailed?(generation, BookStreamError.network, Date())
            // The interface can change from Wi-Fi to cellular without an unsatisfied path.
            player.networkChanged(isOnline: true)
            for _ in 0..<50 where standard.loadedGenerations.last == generation {
                try await Task.sleep(for: .milliseconds(5))
            }
            XCTAssertEqual(standard.loadedGenerations.count, attempt + 1)
            generation = try XCTUnwrap(standard.loadedGenerations.last)
        }
        standard.callbacks.onFailed?(generation, BookStreamError.network, Date())
        player.networkChanged(isOnline: true)
        let report = player.state["loaded"] as? [String: Any]
        XCTAssertEqual(report?["status"] as? String, "failed")
        XCTAssertEqual(report?["bookProblem"] as? String, "unavailable")
        XCTAssertEqual(player.state["queued"] as? Int, 1)
    }

    func testPausingStoppingAndSwitchingCancelBookRetriesAndPermanentFailuresNeverRetry() async throws {
        for problem in [BookStreamError.reconnect, .range, .unsupported, .decoding] {
            let generation = try await openBook("failure-" + problem.logWord.description)
            player.play(by: "app")
            standard.callbacks.onFailed?(generation, problem, Date())
            XCTAssertEqual((player.state["loaded"] as? [String: Any])?["status"] as? String, "failed")
        }
        for action in ["pause", "stop", "switch"] {
            let generation = try await openBook(action)
            player.play(by: "app")
            player.networkChanged(isOnline: false)
            standard.callbacks.onFailed?(generation, BookStreamError.network, Date())
            switch action {
            case "pause": player.lockScreen.use(.pause)
            case "stop": player.stop()
            default: player.load(episode("podcast"), at: 12, play: true)
            }
            let count = standard.loadedGenerations.count
            player.networkChanged(isOnline: true)
            try await Task.sleep(for: .milliseconds(30))
            XCTAssertEqual(standard.loadedGenerations.count, count)
        }
        try await Task.sleep(for: .milliseconds(1050))
        XCTAssertEqual(player.loadedId, "podcast")
        XCTAssertEqual(standard.loadedPositions.last, 12)
    }
}

// MARK: - Sequential playback

extension QueuePlayerTests {
    private func play(_ engine: FakePlaybackEngine, to position: Double) throws -> Int {
        let generation = try XCTUnwrap(engine.loadedGenerations.last)
        engine.isReady = true
        engine.duration = 120
        engine.callbacks.onReady?(generation, PlaybackEngineReadyInfo(duration: 120), Date())
        XCTAssertEqual(engine.transportStatus, .playing)
        engine.callbacks.onPeriodicPosition?(generation, engine.currentTime)
        engine.currentTime = position
        engine.callbacks.onPeriodicPosition?(generation, position)
        return generation
    }

    func testDelayedStartCannotReplaceALockedAdvanceOrADetachedEpisode() async throws {
        changes.episodeOwner = "A"
        player.load(episode("42"), at: 0, play: true, following: [episode("43")])
        player.enterBackground()
        let start = try XCTUnwrap(player.state["selection"] as? Int)
        player.lockScreen.use(.next)
        player.load(episode("42"), at: 0, play: true, following: [], expectedSelection: start)
        XCTAssertEqual(player.loadedId, "43")
        let afterNext = try XCTUnwrap(player.state["selection"] as? Int)
        player.clearSequence("show")
        player.load(episode("43"), at: 0, play: true, following: [episode("44")], expectedSelection: afterNext)
        XCTAssertFalse(player.lockScreen.hasNext)
        XCTAssertEqual(try journal("sequence").last?["sequenceState"] as? String, "cleared")
    }

    func testRestartInOrderIgnoresAnEndFromThePreviousLoadOfTheSameEpisode() async throws {
        player.load(episode("42"), at: 0, play: true)
        let old = try play(standard, to: 25)
        standard.currentTime = 30
        standard.callbacks.onPeriodicPosition?(old, 30)
        let late = Date()
        player.load(episode("42"), at: 0, play: true, following: [])
        standard.callbacks.onEnded?(old, late)
        XCTAssertEqual(player.lockScreen.now?.position, 0)
        XCTAssertFalse(player.lockScreen.hasNext)
        XCTAssertEqual(try changes.read().compactMap { $0["kind"] as? String }, ["position"])
    }

    func testRemoteNextWhileLockedPlaysOneReleaseAtATimeAndRejectsLateEnds() async throws {
        let copy = URL(filePath: "/tmp/43.mp3")
        downloads.copies["43"] = copy
        player.setSpeed(1.5)
        player.setAudioEffects(voiceBoost: true, smartSpeed: true)
        player.setQueue([.init(item: episode("43"), position: 80)], known: [])
        player.load(episode("42"), at: 0, play: true, following: [episode("43"), episode("44")])
        player.enterBackground()
        let remote = player.lockScreen
        let skipped = try play(custom, to: 30)
        let late = Date()
        remote.use(.next)
        custom.callbacks.onEnded?(skipped, late)
        XCTAssertEqual(remote.now?.title, "43")
        XCTAssertEqual(remote.now?.position, 0)
        XCTAssertEqual(custom.loadedURL, copy)
        XCTAssertEqual(custom.lastBaseSpeed, 1.5)
        XCTAssertEqual(custom.lastEffects, PlaybackEngineEffects(voiceBoost: true, smartSpeed: true))
        player.setQueue([.init(item: episode("other"), position: 9), .init(item: episode("43"), position: 0)], known: [])
        _ = try play(custom, to: 12)
        remote.use(.next)
        XCTAssertEqual(remote.now?.title, "44")
        XCTAssertEqual(remote.now?.position, 0)
        XCTAssertEqual(custom.loadedURL, episode("44").url)
        XCTAssertFalse(remote.hasNext)
        let saved = try changes.read()
        XCTAssertEqual(saved.compactMap { $0["kind"] as? String }, ["position", "position"])
        XCTAssertEqual(saved.compactMap { $0["position"] as? Double }, [30, 12])
        XCTAssertEqual(player.state["queued"] as? Int, 2)
        player.load(episode("44"), at: 0, play: true)
        XCTAssertTrue(remote.hasNext)
        remote.use(.next)
        XCTAssertEqual(remote.now?.title, "other")
        XCTAssertEqual(remote.now?.position, 9)
    }

    func testStartingAtANewFeedOnlyReleaseKeepsItBeforeItsFirstTick() async throws {
        changes.episodeOwner = "A"
        let first = QueuePlayer.Item(id: "51", podcastId: "show", url: episode("51").url,
                                     title: "51", episode: ["id": "51", "needsKeep": true])
        player.load(first, at: 0, play: true, following: [episode("52")])
        XCTAssertEqual(try journal("reached").compactMap { $0["episodeId"] as? String }, ["51"])
        XCTAssertNil(try journal("sequence").last?["sequenceState"])
        XCTAssertEqual(player.lockScreen.now?.title, "51")
        XCTAssertTrue(player.lockScreen.hasNext)
    }

    func testLockedArchiveRecordsOnlyReachedEpisodesEvenWithoutProgress() async throws {
        changes.episodeOwner = "first"
        func missing(_ id: String) -> QueuePlayer.Item {
            QueuePlayer.Item(id: id, podcastId: "show", url: episode(id).url,
                             title: id, episode: ["id": id, "needsKeep": true])
        }
        player.load(episode("20"), at: 0, play: true, following: [missing("21"), missing("22"), missing("23")])
        player.enterBackground()
        XCTAssertTrue(try journal("reached", owner: "first").isEmpty)
        XCTAssertEqual(try journal("sequence", owner: "first").last?["episodeId"] as? String, "20")
        let generation = try play(standard, to: 120)
        standard.callbacks.onEnded?(generation, Date())
        XCTAssertEqual(player.lockScreen.now?.title, "21")
        player.lockScreen.use(.next)
        XCTAssertEqual(player.lockScreen.now?.title, "22")
        let reopened = StoredChanges(file: file) { _, _ in XCTFail("Could not reopen") }
        let records = try reopened.read(owner: "first")
        let checkpoints = records.filter { $0["kind"] as? String == "sequence" }
        XCTAssertEqual(checkpoints.compactMap { $0["episodeId"] as? String }, ["20", "21", "22"])
        XCTAssertFalse(checkpoints.contains { $0["synced"] as? Bool == true })
        let active = try XCTUnwrap(checkpoints.last)
        XCTAssertEqual(active["episodeId"] as? String, "22")
        XCTAssertEqual(active["position"] as? Double, 0)
        XCTAssertNil(active["sequenceState"])
        let finished = records.filter { $0["kind"] as? String == "finished" }
        XCTAssertEqual(finished.compactMap { $0["episodeId"] as? String }, ["20"])
        let reached = records.filter { $0["kind"] as? String == "reached" }
        XCTAssertEqual(reached.compactMap { $0["episodeId"] as? String }, ["21", "22"])

        // Answering the oldest checkpoint must leave the later decisions and both archive keeps pending.
        reopened.episodeOwner = "first"
        let oldest = try XCTUnwrap(checkpoints.first)
        let answer = StoredChanges.SequenceState(podcastId: "show", episodeId: "20",
                                                 position: try XCTUnwrap(oldest["position"] as? Double),
                                                 at: try XCTUnwrap(oldest["at"] as? Int))
        let id = try XCTUnwrap(oldest["id"] as? String)
        XCTAssertFalse(try reopened.reconcileSequence(owner: "first", state: answer, answering: id))
        XCTAssertEqual(try journal("sequence", owner: "first").compactMap { $0["episodeId"] as? String }, ["21", "22"])
        XCTAssertEqual(try journal("reached", owner: "first").compactMap { $0["episodeId"] as? String }, ["21", "22"])

        // Keeping the skipped episode acknowledges its reach only.
        try reopened.remove([XCTUnwrap(reached.first?["id"] as? String)])
        XCTAssertEqual(try journal("reached", owner: "first").compactMap { $0["episodeId"] as? String }, ["22"])
        let pending = try journal("sequence", owner: "first")
        XCTAssertEqual(pending.compactMap { $0["id"] as? String },
                       checkpoints.dropFirst().compactMap { $0["id"] as? String })
        XCTAssertFalse(pending.contains { $0["synced"] as? Bool == true })
        XCTAssertTrue(try reopened.read(owner: "second").isEmpty)
    }

    func testTrailingSkipFinishesOnceAndTakesTheLatestManualQueueWhileLocked() async throws {
        changes.episodeOwner = "A"
        let prepared = grant(intervals: [.init(start: 60, end: 90)])
        player.prepared.lookup = { id, _ in id == "one" ? prepared : nil }
        player.setAutomaticAdSkipping(true)
        var events = [QueuePlayer.AdSkip]()
        player.onAdSkipped = { events.append($0) }
        player.load(episode("one"), at: 0, play: true)
        player.setQueue([.init(item: episode("old"), position: 2)], known: [])
        _ = try await waitForLoad(custom, count: 1)
        let generation = try play(custom, to: 59)
        player.enterBackground()
        player.setQueue([.init(item: episode("new"), position: 13)], known: [])
        custom.currentTime = 90
        custom.callbacks.onAdSkipped?(generation, .init(start: 60, end: 90))
        XCTAssertEqual(player.lockScreen.now?.position, 90)
        XCTAssertEqual(player.loadedId, "one")
        let end = Date()
        custom.callbacks.onEnded?(generation, end)
        custom.callbacks.onEnded?(generation, end)
        custom.callbacks.onAdSkipped?(generation, .init(start: 60, end: 90))
        _ = try await waitForLoad(standard, count: 1)
        XCTAssertEqual(player.loadedId, "new")
        XCTAssertEqual(standard.loadedPositions.last, 13)
        XCTAssertEqual(events.count, 1)
        XCTAssertEqual(events.first?.episode.id, "one")
        XCTAssertEqual(events.first?.manifest, prepared.manifest)
        XCTAssertEqual(events.first?.interval, .init(start: 60, end: 90))
        XCTAssertEqual(try journal("finished").compactMap { $0["position"] as? Double }, [90])
        XCTAssertEqual(try journal("taken").compactMap { $0["episodeId"] as? String }, ["new"])
    }

    private var undoToken: String? {
        (player.state["loaded"] as? [String: Any])?["undoSkip"] as? String
    }

    func testOnlyAnActualSkipOffersTemporaryUndoToTheSameListener() async throws {
        changes.episodeOwner = "A"
        let prepared = grant()
        player.prepared.lookup = { _, _ in prepared }
        player.setAutomaticAdSkipping(true)
        player.load(episode("one"), at: 0, play: true)
        _ = try await waitForLoad(custom, count: 1)
        let generation = try play(custom, to: 1)
        XCTAssertNil(undoToken)
        custom.currentTime = 4
        custom.callbacks.onAdSkipped?(generation, .init(start: 2, end: 4))
        let token = try XCTUnwrap(undoToken)
        changes.episodeOwner = "B"
        XCTAssertNil(undoToken)
        player.undoSkip(token)
        XCTAssertEqual(custom.currentTime, 4)
        changes.episodeOwner = "A"
        elapsed = 16
        XCTAssertNil(undoToken)
        player.undoSkip(token)
        XCTAssertEqual(custom.currentTime, 4)
    }

    func testManualRewindAndLockScreenSeekOverrideResumeUntilAnotherPass() async throws {
        changes.episodeOwner = "A"
        let prepared = grant(intervals: [.init(start: 10, end: 30)])
        player.prepared.lookup = { _, _ in prepared }
        player.setAutomaticAdSkipping(true)
        player.load(episode("one"), at: 12, play: true)
        _ = try await waitForLoad(custom, count: 1)
        let generation = try play(custom, to: 30)
        XCTAssertNil(custom.lastEffects.manualPosition)
        custom.callbacks.onAdSkipped?(generation, .init(start: 12, end: 30))
        player.lockScreen.use(.skipBack(offered: 40))
        XCTAssertEqual(custom.currentTime, 15)
        XCTAssertEqual(custom.lastEffects.manualPosition, 15)
        XCTAssertNil(undoToken)
        player.lockScreen.use(.seek(to: 20))
        player.setAudioEffects(voiceBoost: true, smartSpeed: false)
        XCTAssertEqual(custom.lastEffects.manualPosition, 20)
        player.seek(to: 8)
        XCTAssertEqual(custom.lastEffects.manualPosition, 8)
        player.pause(by: "app")
        player.adopt(13)
        XCTAssertNil(custom.lastEffects.manualPosition)
        player.seek(to: 12)
        player.load(episode("two"), at: 14, play: true)
        _ = try await waitForLoad(custom, count: 2)
        XCTAssertNil(custom.lastEffects.manualPosition)
    }

    func testTimestampLoadsWithTheOverrideBeforeTheFirstFrameEvenAtZero() async throws {
        changes.episodeOwner = "A"
        let prepared = grant(intervals: [.init(start: 0, end: 8)])
        player.prepared.lookup = { _, _ in prepared }
        player.setAutomaticAdSkipping(true)
        player.load(episode("one"), at: 0, play: true, manualSeek: true)
        _ = try await waitForLoad(custom, count: 1)
        XCTAssertEqual(custom.lastEffects.manualPosition, 0)
        _ = try play(custom, to: 4)
        player.load(episode("one"), at: 2, play: true, manualSeek: true)
        XCTAssertEqual(custom.currentTime, 2)
        XCTAssertEqual(custom.lastEffects.manualPosition, 2)
    }

    func testUndoUsesTheLatestActualIntervalOnceAndRejectsStaleCommands() async throws {
        changes.episodeOwner = "A"
        let prepared = grant(intervals: [.init(start: 2, end: 4), .init(start: 8, end: 20)])
        player.prepared.lookup = { _, _ in prepared }
        player.setAutomaticAdSkipping(true)
        player.load(episode("one"), at: 3, play: true)
        _ = try await waitForLoad(custom, count: 1)
        let generation = try play(custom, to: 4)
        custom.callbacks.onAdSkipped?(generation, .init(start: 3, end: 4))
        let first = try XCTUnwrap(undoToken)
        custom.currentTime = 20
        custom.callbacks.onAdSkipped?(generation, .init(start: 8, end: 20))
        let latest = try XCTUnwrap(undoToken)
        player.undoSkip(first)
        XCTAssertEqual(custom.currentTime, 20)
        player.undoSkip(latest)
        XCTAssertEqual(custom.currentTime, 8)
        XCTAssertEqual(custom.lastEffects.manualPosition, 8)
        XCTAssertNil(undoToken)
        custom.currentTime = 10
        player.undoSkip(latest)
        XCTAssertEqual(custom.currentTime, 10)

        player.seek(to: 1)
        custom.currentTime = 4
        custom.callbacks.onAdSkipped?(generation, .init(start: 2, end: 4))
        let disabled = try XCTUnwrap(undoToken)
        player.setAutomaticAdSkipping(false)
        player.setAutomaticAdSkipping(true)
        player.undoSkip(disabled)
        XCTAssertNil(undoToken)
        XCTAssertEqual(custom.loadedPositions.last, 4)
    }

    func testTrailingUndoReplaysThePinnedStreamThenReturnsToTheAlreadyTakenEpisode() async throws {
        changes.episodeOwner = "A"
        let first = grant("a", intervals: [.init(start: 60, end: 69), .init(start: 70, end: 79), .init(start: 81, end: 90)])
        let replacement = grant("b")
        var published = first
        player.prepared.lookup = { id, _ in id == "one" ? published : nil }
        player.setAutomaticAdSkipping(true)
        player.load(episode("one"), at: 0, play: true)
        player.setQueue([.init(item: episode("two"), position: 13), .init(item: episode("three"), position: 6)], known: [])
        _ = try await waitForLoad(custom, count: 1)
        let pin = try XCTUnwrap(custom.loadedSources.last?.prepared)
        let generation = try play(custom, to: 90)
        let group = try XCTUnwrap(pin.manifest.playbackIntervals.first)
        XCTAssertEqual(group, .init(start: 60, end: 90))
        custom.callbacks.onAdSkipped?(generation, group)
        custom.callbacks.onEnded?(generation, Date())
        _ = try await waitForLoad(standard, count: 1)
        let interrupted = try play(standard, to: 18)
        let token = try XCTUnwrap(undoToken)
        published = replacement
        player.undoSkip(token)
        XCTAssertEqual(player.loadedId, "one")
        XCTAssertEqual(custom.loadedPositions.last, 60)
        XCTAssertTrue(custom.loadedSources.last?.prepared === pin)
        XCTAssertEqual(custom.lastEffects.manualPosition, 60)
        XCTAssertNil(undoToken)
        guard player.loadedId == "one" else { return }
        let replay = try play(custom, to: 90)
        standard.callbacks.onEnded?(interrupted, Date())
        custom.callbacks.onEnded?(generation, Date())
        XCTAssertEqual(player.loadedId, "one")
        custom.callbacks.onEnded?(replay, Date())
        custom.callbacks.onEnded?(replay, Date())
        _ = try await waitForLoad(standard, count: 2)
        XCTAssertEqual(player.loadedId, "two")
        XCTAssertEqual(standard.loadedPositions.last, 18)
        XCTAssertEqual(try journal("finished").compactMap { $0["episodeId"] as? String }, ["one"])
        XCTAssertEqual(try journal("taken").compactMap { $0["episodeId"] as? String }, ["two"])
        XCTAssertEqual(player.state["queued"] as? Int, 1)
        player.lockScreen.use(.next)
        XCTAssertEqual(player.loadedId, "three")
    }

    func testSequentialUndoDoesNotReplaceTheSuccessorCheckpointOrResumeAClearedOrder() async throws {
        changes.episodeOwner = "A"
        let prepared = grant(intervals: [.init(start: 60, end: 90)])
        player.prepared.lookup = { id, _ in id == "one" ? prepared : nil }
        player.setAutomaticAdSkipping(true)
        player.setQueue([.init(item: episode("manual"), position: 5)], known: [])
        player.load(episode("one"), at: 0, play: true, following: [episode("two"), episode("three")])
        _ = try await waitForLoad(custom, count: 1)
        let generation = try play(custom, to: 90)
        custom.callbacks.onAdSkipped?(generation, .init(start: 60, end: 90))
        custom.callbacks.onEnded?(generation, Date())
        _ = try await waitForLoad(standard, count: 1)
        _ = try play(standard, to: 7)
        player.undoSkip(try XCTUnwrap(undoToken))
        XCTAssertEqual((player.state["loaded"] as? [String: Any])?["sequenceNext"] as? String, "two")
        let replay = try play(custom, to: 81)
        player.enterBackground()
        let checkpoint = try XCTUnwrap(try journal("sequence").last)
        XCTAssertEqual(checkpoint["episodeId"] as? String, "two")
        XCTAssertEqual(checkpoint["position"] as? Double, 7)
        player.detachSequence("show")
        custom.currentTime = 90
        custom.callbacks.onEnded?(replay, Date())
        XCTAssertEqual(player.loadedId, "one")
        XCTAssertFalse(player.lockScreen.hasNext)
        XCTAssertEqual(try journal("finished").count, 1)
        XCTAssertTrue(try journal("taken").isEmpty)
    }

    func testUndoAfterCaughtUpPlaysTheActualTailOnceWithoutRedatingCompletion() async throws {
        changes.episodeOwner = "A"
        let prepared = grant(intervals: [.init(start: 60, end: 90)])
        player.prepared.lookup = { _, _ in prepared }
        player.setAutomaticAdSkipping(true)
        player.load(episode("one"), at: 70, play: true, following: [])
        _ = try await waitForLoad(custom, count: 1)
        let generation = try play(custom, to: 90)
        custom.callbacks.onAdSkipped?(generation, .init(start: 70, end: 90))
        custom.callbacks.onEnded?(generation, Date())
        let checkpoint = try XCTUnwrap(try journal("sequence").last?["id"] as? String)
        player.undoSkip(try XCTUnwrap(undoToken))
        XCTAssertEqual(custom.loadedPositions.last, 70)
        XCTAssertEqual(custom.lastEffects.manualPosition, 70)
        // A tail can finish before the first periodic callback.
        let replay = try XCTUnwrap(custom.loadedGenerations.last)
        custom.isReady = true
        custom.duration = 90
        custom.callbacks.onReady?(replay, PlaybackEngineReadyInfo(duration: 90, isPositionedAtStart: true), Date())
        custom.currentTime = 90
        custom.callbacks.onEnded?(replay, Date())
        XCTAssertEqual(try journal("sequence").last?["id"] as? String, checkpoint)
        XCTAssertEqual(try journal("finished").count, 1)
        XCTAssertEqual((player.state["loaded"] as? [String: Any])?["caughtUp"] as? Bool, true)
        player.play(by: "app")
        XCTAssertNil(custom.lastEffects.manualPosition)
        custom.currentTime = 12
        custom.callbacks.onPeriodicPosition?(replay, 12)
        player.enterBackground()
        XCTAssertEqual(try journal("sequence").last?["position"] as? Double, 12)
    }

    func testUndoCannotRecoverAfterASecondAdvanceOrALaterSelectionOfTheSameEpisode() async throws {
        changes.episodeOwner = "A"
        let prepared = grant(intervals: [.init(start: 60, end: 90)])
        player.prepared.lookup = { _, _ in prepared }
        player.setAutomaticAdSkipping(true)
        player.load(episode("one"), at: 0, play: true, following: [episode("two"), episode("three")])
        _ = try await waitForLoad(custom, count: 1)
        let first = try play(custom, to: 90)
        custom.callbacks.onAdSkipped?(first, .init(start: 60, end: 90))
        let token = try XCTUnwrap(undoToken)
        custom.callbacks.onEnded?(first, Date())
        _ = try await waitForLoad(custom, count: 2)
        let second = try play(custom, to: 120)
        custom.callbacks.onEnded?(second, Date())
        _ = try await waitForLoad(custom, count: 3)
        XCTAssertNil(undoToken)
        player.undoSkip(token)
        XCTAssertEqual(player.loadedId, "three")
        player.load(episode("one"), at: 12, play: true, following: [])
        _ = try await waitForLoad(custom, count: 4)
        player.undoSkip(token)
        XCTAssertEqual(player.lockScreen.now?.position, 12)
    }

    func testAStaleUndoCannotSeekAReopenedSourceOrThePublisherAfterRecovery() async throws {
        changes.episodeOwner = "A"
        let prepared = grant()
        player.prepared.lookup = { _, _ in prepared }
        player.setAutomaticAdSkipping(true)
        player.load(episode("one"), at: 0, play: true)
        _ = try await waitForLoad(custom, count: 1)
        let generation = try play(custom, to: 4)
        custom.callbacks.onAdSkipped?(generation, .init(start: 2, end: 4))
        let token = try XCTUnwrap(undoToken)
        custom.callbacks.onFailed?(generation, URLError(.networkConnectionLost), Date())
        let retry = try await waitForLoad(custom, count: 2)
        XCTAssertNil(undoToken)
        player.undoSkip(token)
        XCTAssertEqual(custom.currentTime, 4)
        custom.callbacks.onFailed?(retry, URLError(.fileDoesNotExist), Date())
        player.playPublisher()
        player.undoSkip(token)
        XCTAssertEqual(standard.loadedSources.last?.url, episode("one").url)
        XCTAssertEqual(standard.currentTime, 0)
        XCTAssertNil(undoToken)
    }

    func testTrailingResumeBeforeFirstTickCompletesSequenceWithoutTakingManualQueue() async throws {
        changes.episodeOwner = "A"
        let prepared = grant(intervals: [.init(start: 60, end: 90)])
        player.prepared.lookup = { _, _ in prepared }
        player.setAutomaticAdSkipping(true)
        player.setQueue([.init(item: episode("manual"), position: 5)], known: [])
        player.load(episode("last"), at: 70, play: true, following: [])
        player.enterBackground()
        let generation = try await waitForLoad(custom, count: 1)
        custom.duration = 90
        custom.isReady = true
        custom.callbacks.onReady?(generation, PlaybackEngineReadyInfo(duration: 90, isPositionedAtStart: true), Date())
        custom.currentTime = 90
        custom.callbacks.onAdSkipped?(generation, .init(start: 70, end: 90))
        custom.callbacks.onEnded?(generation, Date())
        custom.callbacks.onEnded?(generation, Date())
        XCTAssertEqual(player.loadedId, "last")
        XCTAssertEqual(player.state["queued"] as? Int, 1)
        XCTAssertEqual(try journal("finished").count, 1)
        XCTAssertTrue(try journal("taken").isEmpty)
        let boundary = try XCTUnwrap(try journal("sequence").last)
        XCTAssertEqual(boundary["sequenceState"] as? String, "caughtUp")
        XCTAssertEqual(boundary["position"] as? Double, 90)
    }

    func testDisablingCancelsCutsAndDecoderFallbackKeepsTheSamePreparedStream() async throws {
        changes.episodeOwner = "A"
        let prepared = grant()
        player.prepared.lookup = { _, _ in prepared }
        player.onAdSkipped = { _ in XCTFail("Stale cut") }
        player.load(episode("one"), at: 0, play: true)
        _ = try await waitForLoad(standard, count: 1)
        let pin = try XCTUnwrap(standard.loadedSources.last?.prepared)
        player.setAutomaticAdSkipping(true)
        let generation = try play(custom, to: 1)
        player.setAutomaticAdSkipping(false)
        XCTAssertTrue(standard.loadedSources.last?.prepared === pin)
        XCTAssertEqual(standard.loadedPositions.last, 1)
        custom.callbacks.onAdSkipped?(generation, .init(start: 2, end: 4))
        player.setAutomaticAdSkipping(true)
        let retry = try play(custom, to: 1.5)
        custom.callbacks.onFallbackToStandard?(retry, .unsupportedFormat, Date())
        XCTAssertTrue(standard.loadedSources.last?.prepared === pin)
        XCTAssertEqual(standard.loadedPositions.last, 1.5)
        player.setAudioEffects(voiceBoost: true, smartSpeed: false)
        XCTAssertEqual(custom.loadedGenerations.count, 2)
        XCTAssertTrue(try journal("finished").isEmpty)
    }

    func testInterruptionJustAfterCrossingABreakKeepsSourceTimeBeforeTheNextTick() async throws {
        changes.episodeOwner = "A"
        let prepared = grant(intervals: [.init(start: 10, end: 55)])
        player.prepared.lookup = { _, _ in prepared }
        player.setAutomaticAdSkipping(true)
        player.load(episode("one"), at: 0, play: true)
        _ = try await waitForLoad(custom, count: 1)
        _ = try play(custom, to: 9.9)
        player.enterBackground()
        custom.currentTime = 55.1
        player.session.tell(.interrupted(isClear: true), Date())
        XCTAssertEqual(player.lockScreen.now?.position, 55.1)
        XCTAssertEqual(try journal("position").last?["position"] as? Double, 55.1)
        player.lockScreen.use(.seek(to: 72))
        XCTAssertEqual(custom.currentTime, 72)
        XCTAssertEqual(player.lockScreen.now?.position, 72)
        XCTAssertTrue(try journal("finished").isEmpty)
    }

    func testSequenceFinishesInBackgroundWithoutTakingTheQueue() async throws {
        changes.episodeOwner = "A"
        player.load(episode("42"), at: 90, play: true)
        player.setQueue([.init(item: episode("other"), position: 3), .init(item: episode("43"), position: 70)], known: [])
        player.load(episode("42"), at: 0, play: true, following: [episode("43"), episode("44")])
        player.enterBackground()
        let remote = player.lockScreen
        XCTAssertEqual(remote.now?.position, 0)
        XCTAssertTrue(remote.hasNext)
        XCTAssertEqual((player.state["loaded"] as? [String: Any])?["sequenceNext"] as? String, "43")
        for id in ["42", "43", "44"] {
            XCTAssertEqual(remote.now?.title, id)
            XCTAssertEqual(remote.now?.position, 0)
            let generation = try play(standard, to: 120)
            let end = Date()
            standard.callbacks.onEnded?(generation, end)
            standard.callbacks.onEnded?(generation, end)
        }
        XCTAssertEqual(remote.now?.title, "44")
        XCTAssertEqual(remote.now?.rate, 0)
        XCTAssertFalse(remote.hasNext)
        XCTAssertEqual(player.state["queued"] as? Int, 2)
        let boundary = try XCTUnwrap(try journal("sequence").last)
        XCTAssertEqual(boundary["episodeId"] as? String, "44")
        XCTAssertEqual(boundary["sequenceState"] as? String, "caughtUp")
        XCTAssertEqual(boundary["position"] as? Double, 120)
        XCTAssertEqual((player.state["loaded"] as? [String: Any])?["caughtUp"] as? Bool, true)
        let saved = try changes.read(owner: "A")
        XCTAssertEqual(saved.filter { $0["kind"] as? String == "finished" }.compactMap { $0["episodeId"] as? String },
                       ["42", "43", "44"])
        XCTAssertFalse(saved.contains { $0["kind"] as? String == "taken" })
    }
}

extension QueuePlayerTests {
    /// A fresh reader sees exactly what would survive killing the app without another callback.
    private func journal(_ kind: String, owner: String = "A") throws -> [[String: Any]] {
        let disk = StoredChanges(file: file) { _, _ in XCTFail("Journal unreadable") }
        return try disk.read(owner: owner).filter { $0["kind"] as? String == kind }
    }

    func testBackgroundAndInterruptionCheckpointOnlySequentialPlayback() async throws {
        changes.episodeOwner = "A"
        player.load(episode("42"), at: 0, play: true, following: [episode("43")])
        XCTAssertEqual(try journal("sequence").last?["position"] as? Double, 0)
        _ = try play(standard, to: 25)
        player.enterBackground()
        XCTAssertEqual(try journal("sequence").last?["position"] as? Double, 25)
        standard.currentTime = 29
        player.session.tell(.interrupted(isClear: true), Date())
        XCTAssertEqual(try journal("sequence").last?["position"] as? Double, 29)
        player.load(episode("42"), at: 0, play: true)
        player.session.tell(.resumeRecommended(true), Date())
        player.play(by: "app")
        standard.currentTime = 33
        standard.callbacks.onPeriodicPosition?(try XCTUnwrap(standard.loadedGenerations.last), 33)
        player.pause(by: "app")
        XCTAssertEqual(try journal("position").last?["position"] as? Double, 33)
        XCTAssertEqual(try journal("sequence").last?["position"] as? Double, 29)
        XCTAssertTrue(try journal("sequence", owner: "B").isEmpty)
    }

    func testOnlyTheLatestCompletedSeekChangesTheSequenceEvenAfterSwitching() async throws {
        changes.episodeOwner = "A"
        player.load(episode("42"), at: 0, play: true, following: [])
        _ = try play(standard, to: 71)
        standard.deferSeeks = true
        player.seek(to: 16)
        player.seek(to: 30)
        standard.finishSeek(success: true)
        player.enterBackground()
        XCTAssertEqual(try journal("sequence").last?["position"] as? Double, 71)
        standard.finishSeek(success: true)
        XCTAssertEqual(try journal("sequence").last?["position"] as? Double, 30)
        player.seek(to: 70)
        standard.finishSeek(success: false)
        player.pause(by: "app")
        XCTAssertEqual(try journal("sequence").last?["position"] as? Double, 30)
        player.seek(to: 105)
        player.load(episode("other"), at: 0, play: true)
        standard.finishSeek(success: true)
        XCTAssertEqual(try journal("sequence").last?["position"] as? Double, 30)
        XCTAssertEqual(try journal("position").last?["position"] as? Double, 30)
    }

    func testRestoringCaughtUpKeepsTheBoundaryEvenWhenTheFileReportsALongerDuration() async throws {
        changes.episodeOwner = "A"
        changes.addSequence(120, episodeId: "50", podcastId: "show", at: Date(), sequenceState: "caughtUp")
        let boundary = try journal("sequence").last?["id"] as? String
        player.load(episode("50"), at: 120, play: false, following: [], caughtUp: true)
        let generation = try XCTUnwrap(standard.loadedGenerations.last)
        standard.isReady = true
        standard.duration = 130
        standard.callbacks.onReady?(generation, PlaybackEngineReadyInfo(duration: 130), Date())
        player.enterBackground()
        XCTAssertEqual(player.lockScreen.now?.rate, 0)
        XCTAssertEqual(player.lockScreen.now?.position, 120)
        XCTAssertFalse(player.lockScreen.hasNext)
        XCTAssertEqual((player.state["loaded"] as? [String: Any])?["caughtUp"] as? Bool, true)
        XCTAssertEqual(try journal("sequence").last?["id"] as? String, boundary)
        player.lockScreen.use(.play)
        XCTAssertEqual(player.lockScreen.now?.position, 0)
        XCTAssertNil(try journal("sequence").last?["sequenceState"])
    }

    func testLockedAdvanceCheckpointsTheSuccessorEvenBeforeItsFirstTick() async throws {
        changes.episodeOwner = "A"
        player.load(episode("42"), at: 0, play: true, following: [episode("43"), episode("44")])
        player.enterBackground()
        _ = try play(standard, to: 25)
        player.lockScreen.use(.next)
        XCTAssertEqual(try journal("sequence").last?["episodeId"] as? String, "43")
        XCTAssertEqual(try journal("sequence").last?["position"] as? Double, 0)
        let generation = try play(standard, to: 120)
        standard.callbacks.onEnded?(generation, Date())
        XCTAssertEqual(try journal("sequence").last?["episodeId"] as? String, "44")
        XCTAssertEqual(try journal("sequence").last?["position"] as? Double, 0)
        let last = try play(standard, to: 120)
        standard.callbacks.onEnded?(last, Date())
        XCTAssertEqual(try journal("sequence").last?["position"] as? Double, 120)
    }

    func testOnlyTheLastActiveShowRestoresAndCueingItDoesNotRedateTheCheckpoint() async throws {
        changes.episodeOwner = "A"
        let other = QueuePlayer.Item(id: "B1", podcastId: "B", url: episode("B1").url,
                                     title: "B1", episode: ["id": "B1", "title": "B1"])
        player.load(episode("42"), at: 0, play: true, following: [])
        _ = try play(standard, to: 30)
        player.load(other, at: 0, play: true, following: [])
        XCTAssertEqual(try journal("sequence").compactMap { $0["position"] as? Double }, [30, 0])
        XCTAssertEqual(try journal("selection").last?["podcastId"] as? String, "B")
        player.load(other, at: 0, play: true)
        XCTAssertEqual(try journal("selection").last?["podcastId"] as? String, "")
        player.load(episode("42"), at: 30, play: true, following: [])
        player.stop()
        let id = try XCTUnwrap(try journal("sequence").last?["id"] as? String)
        player.load(episode("42"), at: 30, play: false, following: [])
        XCTAssertEqual(try journal("sequence").last?["id"] as? String, id)
        XCTAssertEqual(try journal("selection").last?["podcastId"] as? String, "show")
        try changes.forget(podcastId: "show", owner: "A")
        XCTAssertTrue(try journal("selection").isEmpty)
        XCTAssertEqual(try journal("sequence").compactMap { $0["podcastId"] as? String }, ["B"])
    }

    func testEngineSwitchDuringAnUnconfirmedSeekKeepsLastHeardPlace() async throws {
        changes.episodeOwner = "A"
        player.load(episode("42"), at: 0, play: true, following: [])
        _ = try play(standard, to: 45)
        standard.deferSeeks = true
        player.seek(to: 80)
        player.setAudioEffects(voiceBoost: true, smartSpeed: true)
        player.enterBackground()
        standard.finishSeek(success: true)
        XCTAssertEqual(try journal("sequence").last?["position"] as? Double, 45)
    }

    func testRepeatedOfflineCheckpointsKeepOnlyTheLatestHistoryAndSequenceForReplay() async throws {
        changes.episodeOwner = "A"
        player.load(episode("42"), at: 0, play: true, following: [])
        _ = try play(standard, to: 10)
        for second in 10...50 {
            standard.currentTime = Double(second)
            player.enterBackground()
        }
        XCTAssertEqual(try journal("sequence").compactMap { $0["position"] as? Double }, [50])
        XCTAssertEqual(try journal("position").compactMap { $0["position"] as? Double }, [50])
        let history = try XCTUnwrap(try journal("position").last?["id"] as? String)
        try changes.remove([history])
        XCTAssertEqual(try journal("sequence").last?["position"] as? Double, 50)
    }

    func testAnEndDeliveredAfterARewindCannotAdvanceTheSequence() async throws {
        changes.episodeOwner = "A"
        player.load(episode("42"), at: 0, play: true, following: [episode("43")])
        let generation = try play(standard, to: 120)
        let oldEnd = Date().addingTimeInterval(-1)
        player.seek(to: 54)
        standard.callbacks.onEnded?(generation, oldEnd)
        XCTAssertEqual(player.loadedId, "42")
        XCTAssertEqual(try journal("sequence").last?["position"] as? Double, 54)
        XCTAssertTrue(try journal("finished").isEmpty)
    }
}

extension QueuePlayerTests {
    func testRemovingAPrefetchedDownloadWhilePausedReleasesOnlyItsCopy() async throws {
        downloads.copies["43"] = URL(filePath: "/tmp/43.mp3")
        player.load(episode("42"), at: 0, play: true, following: [episode("43")])
        _ = try play(standard, to: 110)
        player.pause(by: "app")
        XCTAssertNotNil(standard.prefetchedToken)
        downloads.copies.removeValue(forKey: "43")
        downloads.onRemoval?("43")
        XCTAssertNil(standard.prefetchedToken)
        XCTAssertEqual(player.lockScreen.now?.position, 110)
        XCTAssertEqual(standard.loadedURL, episode("42").url)
        player.lockScreen.use(.next)
        XCTAssertEqual(standard.loadedURL, episode("43").url)
    }

    func testLockedDownloadsStopAtTheFirstMissingReleaseUntilExplicitSkip() async throws {
        changes.episodeOwner = "A"
        for id in ["41", "42", "44"] { downloads.copies[id] = URL(filePath: "/tmp/\(id).mp3") }
        player.networkChanged(isOnline: false)
        player.setAudioEffects(voiceBoost: true, smartSpeed: true)
        player.setQueue([.init(item: episode("44"), position: 70)], known: [])
        player.load(episode("41"), at: 0, play: true, following: ["42", "43", "44"].map(episode))
        player.enterBackground()
        for id in ["41", "42"] {
            XCTAssertEqual(custom.loadedURL, downloads.copies[id])
            let generation = try play(custom, to: 120)
            custom.callbacks.onEnded?(generation, Date())
        }
        XCTAssertEqual(player.lockScreen.now?.title, "43")
        XCTAssertEqual(player.lockScreen.now?.rate, 0)
        XCTAssertEqual((player.state["loaded"] as? [String: Any])?["status"] as? String, "failed")
        XCTAssertEqual(try journal("sequence").last?["episodeId"] as? String, "43")
        XCTAssertEqual(try journal("sequence").last?["position"] as? Double, 0)
        player.lockScreen.use(.next)
        XCTAssertEqual(player.lockScreen.now?.title, "44")
        XCTAssertEqual(player.lockScreen.now?.position, 0)
        XCTAssertEqual(custom.loadedURL, downloads.copies["44"])
        XCTAssertEqual(try journal("finished").compactMap { $0["episodeId"] as? String }, ["41", "42"])
        XCTAssertTrue(try journal("taken").isEmpty)
        XCTAssertEqual(player.state["queued"] as? Int, 1)
    }

    func testFailedStreamRestoresItsLastConfirmedTimeAndIgnoresLateRetryAfterSkip() async throws {
        changes.episodeOwner = "A"
        let copy = URL(filePath: "/tmp/44.mp3")
        downloads.copies["44"] = copy
        player.load(episode("43"), at: 0, play: true, following: [episode("44")])
        let generation = try play(standard, to: 39)
        standard.currentTime = 0 // The engine lost its playhead on failure.
        standard.callbacks.onFailed?(generation, URLError(.networkConnectionLost), Date())
        XCTAssertEqual((player.state["loaded"] as? [String: Any])?["status"] as? String, "failed")
        XCTAssertEqual(player.lockScreen.now?.position, 39)
        let saved = try XCTUnwrap(try journal("sequence").last)
        XCTAssertEqual(saved["episodeId"] as? String, "43")
        XCTAssertEqual(saved["position"] as? Double, 39)
        player.stop()
        player.networkChanged(isOnline: false)
        player.load(episode("43"), at: 39, play: false, following: [episode("44")])
        player.networkChanged(isOnline: true)
        XCTAssertEqual((player.state["loaded"] as? [String: Any])?["status"] as? String, "failed")
        player.play(by: "app")
        XCTAssertEqual(standard.loadedURL, episode("43").url)
        XCTAssertEqual(standard.loadedPositions.last, 39)
        let retry = try XCTUnwrap(standard.loadedGenerations.last)
        player.lockScreen.use(.next)
        standard.callbacks.onFailed?(retry, URLError(.timedOut), Date())
        standard.callbacks.onEnded?(retry, Date())
        XCTAssertEqual(standard.loadedURL, copy)
        XCTAssertEqual(player.lockScreen.now?.title, "44")
        XCTAssertEqual(try journal("sequence").last?["position"] as? Double, 0)
        XCTAssertTrue(try journal("finished").isEmpty)
    }

    func testFailedRetryAfterShowNotesSeekKeepsTheConfirmedPlaceWithoutMedia() async throws {
        changes.episodeOwner = "A"
        player.load(episode("43"), at: 0, play: true, following: [episode("44")])
        let generation = try play(standard, to: 39)
        standard.callbacks.onFailed?(generation, URLError(.networkConnectionLost), Date())
        player.networkChanged(isOnline: false)
        player.seek(to: 85)
        player.play(by: "app")
        player.enterBackground()
        XCTAssertEqual(player.lockScreen.now?.position, 39)
        XCTAssertEqual(try journal("sequence").last?["position"] as? Double, 39)
        XCTAssertEqual(try journal("position").last?["position"] as? Double, 39)
    }

    func testOfflineStallAndSecondMissingEpisodeEachWaitForTheListener() async throws {
        changes.episodeOwner = "A"
        downloads.copies["44"] = URL(filePath: "/tmp/44.mp3")
        player.load(episode("42"), at: 0, play: true, following: [episode("43"), episode("44")])
        let generation = try play(standard, to: 110)
        player.networkChanged(isOnline: false)
        XCTAssertEqual(player.lockScreen.now?.rate, 1) // Already buffered audio can continue.
        standard.transportStatus = .waiting
        standard.callbacks.onStatusChanged?(generation, .waiting, true, false, Date())
        XCTAssertEqual((player.state["loaded"] as? [String: Any])?["status"] as? String, "failed")
        XCTAssertEqual(try journal("sequence").last?["position"] as? Double, 110)
        player.lockScreen.use(.next)
        XCTAssertEqual(player.lockScreen.now?.title, "43")
        XCTAssertEqual((player.state["loaded"] as? [String: Any])?["status"] as? String, "failed")
        XCTAssertEqual(try journal("sequence").last?["position"] as? Double, 0)
        player.play(by: "app")
        XCTAssertEqual((player.state["loaded"] as? [String: Any])?["status"] as? String, "failed")
        player.networkChanged(isOnline: true)
        XCTAssertEqual(player.lockScreen.now?.rate, 0)
        player.play(by: "app")
        XCTAssertEqual(standard.loadedURL, episode("43").url)
        XCTAssertEqual(standard.loadedPositions.last, 0)
        XCTAssertTrue(try journal("finished").isEmpty)
    }

    func testMissingFinalEpisodeCanRetryAndOnlyItsNaturalEndRestoresAsCaughtUpOffline() async throws {
        changes.episodeOwner = "A"
        player.setQueue([.init(item: episode("44"), position: 3)], known: [])
        player.networkChanged(isOnline: false)
        player.load(episode("44"), at: 0, play: true, following: [])
        XCTAssertEqual((player.state["loaded"] as? [String: Any])?["status"] as? String, "failed")
        XCTAssertFalse(player.lockScreen.hasNext)
        XCTAssertEqual(try journal("sequence").last?["episodeId"] as? String, "44")
        XCTAssertNil(try journal("sequence").last?["sequenceState"])
        XCTAssertTrue(try journal("finished").isEmpty)

        player.networkChanged(isOnline: true)
        player.play(by: "app")
        let generation = try play(standard, to: 120)
        XCTAssertNil(try journal("sequence").last?["sequenceState"])
        standard.callbacks.onEnded?(generation, Date())
        XCTAssertEqual(try journal("sequence").last?["sequenceState"] as? String, "caughtUp")
        XCTAssertEqual(try journal("finished").compactMap { $0["episodeId"] as? String }, ["44"])
        XCTAssertTrue(try journal("taken").isEmpty)
        XCTAssertEqual(player.state["queued"] as? Int, 1)

        player.stop()
        player.networkChanged(isOnline: false)
        player.load(episode("44"), at: 120, play: false, following: [], caughtUp: true)
        let restored = try XCTUnwrap(player.state["loaded"] as? [String: Any])
        XCTAssertEqual(restored["caughtUp"] as? Bool, true)
        XCTAssertEqual(restored["status"] as? String, "paused")
        XCTAssertEqual(player.lockScreen.now?.position, 120)

        player.networkChanged(isOnline: true)
        player.lockScreen.use(.play)
        XCTAssertEqual(standard.loadedPositions.last, 0)
        XCTAssertEqual(player.lockScreen.now?.position, 0)
    }

    func testClearingWhilePlayingFinishesOnlyTheCurrentEpisodeWithoutThePage() async throws {
        changes.episodeOwner = "A"
        player.setQueue([.init(item: episode("43"), position: 80), .init(item: episode("other"), position: 9)], known: [])
        player.load(episode("42"), at: 0, play: true, following: [episode("43")])
        let generation = try play(standard, to: 30)
        XCTAssertNotNil(standard.prefetchedToken)
        player.clearSequence("show")
        XCTAssertNil(standard.prefetchedToken)
        XCTAssertFalse(player.lockScreen.hasNext)
        XCTAssertEqual(standard.transportStatus, .playing)
        XCTAssertNil((player.state["loaded"] as? [String: Any])?["sequenceNext"])
        let clear = try XCTUnwrap(try journal("sequence").last)
        XCTAssertEqual(clear["sequenceState"] as? String, "cleared")
        XCTAssertEqual(clear["episodeId"] as? String, "42")
        XCTAssertEqual(clear["position"] as? Double, 30)
        XCTAssertEqual(try journal("selection").last?["podcastId"] as? String, "")

        player.enterBackground()
        player.lockScreen.use(.next)
        standard.currentTime = 120
        standard.callbacks.onPeriodicPosition?(generation, 120)
        standard.callbacks.onEnded?(generation, Date())
        XCTAssertEqual(player.lockScreen.now?.title, "42")
        XCTAssertEqual(player.lockScreen.now?.rate, 0)
        XCTAssertEqual(player.state["queued"] as? Int, 2)
        XCTAssertTrue(try journal("taken").isEmpty)
        XCTAssertEqual(try journal("finished").compactMap { $0["episodeId"] as? String }, ["42"])
        XCTAssertEqual(try journal("sequence").last?["id"] as? String, clear["id"] as? String)
    }

    func testClearingCaughtUpReplacesTheBoundaryAndIgnoresADuplicateEnd() async throws {
        changes.episodeOwner = "A"
        player.setQueue([.init(item: episode("other"), position: 9)], known: [])
        player.load(episode("50"), at: 0, play: true, following: [])
        let generation = try play(standard, to: 120)
        let end = Date()
        standard.callbacks.onEnded?(generation, end)
        XCTAssertEqual(try journal("sequence").last?["sequenceState"] as? String, "caughtUp")

        player.clearSequence("show")
        standard.callbacks.onEnded?(generation, end)
        player.enterBackground()
        let saved = try XCTUnwrap(try journal("sequence").last)
        XCTAssertEqual(saved["sequenceState"] as? String, "cleared")
        XCTAssertEqual(saved["episodeId"] as? String, "50")
        XCTAssertEqual(saved["position"] as? Double, 120)
        XCTAssertEqual(try journal("selection").last?["podcastId"] as? String, "")
        XCTAssertNil((player.state["loaded"] as? [String: Any])?["caughtUp"])
        XCTAssertFalse(player.lockScreen.hasNext)
        XCTAssertEqual(player.state["queued"] as? Int, 1)
        XCTAssertTrue(try journal("taken").isEmpty)
    }

    func testClearingAnotherShowLeavesTheSelectedSequenceAndItsPlaybackIntact() async throws {
        changes.episodeOwner = "A"
        let other = QueuePlayer.Item(id: "B1", podcastId: "B", url: episode("B1").url,
                                     title: "B1", episode: ["id": "B1", "title": "B1"])
        player.load(other, at: 0, play: true, following: [])
        _ = try play(standard, to: 18)
        player.load(episode("42"), at: 0, play: true, following: [episode("43")])
        let generation = try play(standard, to: 30)
        player.clearSequence("B")
        let clear = try journal("sequence").last { $0["podcastId"] as? String == "B" }
        XCTAssertEqual(clear?["sequenceState"] as? String, "cleared")
        XCTAssertEqual(clear?["position"] as? Double, 18)
        XCTAssertEqual(try journal("selection").last?["podcastId"] as? String, "show")
        XCTAssertTrue(player.lockScreen.hasNext)
        XCTAssertEqual(standard.transportStatus, .playing)
        standard.currentTime = 120
        standard.callbacks.onPeriodicPosition?(generation, 120)
        standard.callbacks.onEnded?(generation, Date())
        XCTAssertEqual(player.loadedId, "43")
        XCTAssertEqual(try journal("sequence").last?["episodeId"] as? String, "43")
    }

    func testClearingAFailedStreamOfflineStaysClearedAfterReconnectAndLateEvents() async throws {
        changes.episodeOwner = "A"
        player.setQueue([.init(item: episode("43"), position: 80), .init(item: episode("44"), position: 9)], known: [])
        player.load(episode("43"), at: 0, play: true, following: [episode("44")])
        let generation = try play(standard, to: 30)
        player.networkChanged(isOnline: false)
        standard.callbacks.onFailed?(generation, URLError(.networkConnectionLost), Date())
        player.clearSequence("show")
        let attempts = standard.loadedGenerations
        player.networkChanged(isOnline: true)
        player.lockScreen.use(.next)
        standard.callbacks.onPeriodicPosition?(generation, 120)
        standard.callbacks.onEnded?(generation, Date())
        player.enterBackground()

        let place = try XCTUnwrap(try journal("sequence").last)
        XCTAssertEqual(place["sequenceState"] as? String, "cleared")
        XCTAssertEqual(place["position"] as? Double, 30)
        XCTAssertEqual(try journal("selection").last?["podcastId"] as? String, "")
        XCTAssertEqual(standard.loadedGenerations, attempts)
        XCTAssertFalse(player.lockScreen.hasNext)
        XCTAssertEqual(player.state["queued"] as? Int, 2)
        XCTAssertTrue(try journal("taken").isEmpty)
        XCTAssertTrue(try journal("finished").isEmpty)
    }

    func testClearCancelsAPendingRetryAndLateEventsCannotOverwriteTheReplacement() async throws {
        changes.episodeOwner = "A"
        player.setQueue([.init(item: episode("43"), position: 80), .init(item: episode("44"), position: 9)], known: [])
        player.load(episode("42"), at: 0, play: true, following: [episode("43")])
        let generation = try play(standard, to: 30)
        player.networkChanged(isOnline: false)
        standard.callbacks.onFailed?(generation, URLError(.networkConnectionLost), Date())
        XCTAssertEqual((player.state["loaded"] as? [String: Any])?["status"] as? String, "failed")
        player.networkChanged(isOnline: true)
        XCTAssertEqual((player.state["loaded"] as? [String: Any])?["status"] as? String, "failed")
        player.play(by: "app")
        let retry = try XCTUnwrap(standard.loadedGenerations.last)
        XCTAssertNotEqual(retry, generation)
        XCTAssertEqual((player.state["loaded"] as? [String: Any])?["status"] as? String, "waiting")
        player.clearSequence("show")
        let attempts = standard.loadedGenerations
        standard.isReady = true
        standard.callbacks.onReady?(retry, PlaybackEngineReadyInfo(duration: 120), Date())
        player.networkChanged(isOnline: false)
        player.networkChanged(isOnline: true)
        XCTAssertEqual(standard.loadedGenerations, attempts)
        XCTAssertEqual((player.state["loaded"] as? [String: Any])?["status"] as? String, "paused")
        XCTAssertEqual(try journal("sequence").last?["sequenceState"] as? String, "cleared")

        player.load(episode("44"), at: 0, play: true, following: [])
        standard.callbacks.onPeriodicPosition?(generation, 120)
        standard.callbacks.onEnded?(generation, Date())
        standard.callbacks.onFailed?(generation, URLError(.networkConnectionLost), Date())
        XCTAssertEqual(player.loadedId, "44")
        let current = try XCTUnwrap(try journal("sequence").last)
        XCTAssertEqual(current["episodeId"] as? String, "44")
        XCTAssertEqual(current["position"] as? Double, 0)
        standard.callbacks.onEnded?(retry, Date())
        standard.callbacks.onFailed?(retry, URLError(.networkConnectionLost), Date())
        XCTAssertNil(current["sequenceState"])
        XCTAssertEqual(try journal("sequence").last?["id"] as? String, current["id"] as? String)
        XCTAssertEqual(player.state["queued"] as? Int, 2)
        XCTAssertTrue(try journal("taken").isEmpty)
        XCTAssertTrue(try journal("finished").isEmpty)
    }
}

// MARK: - Ordinary playback while the page is suspended

extension QueuePlayerTests {
    func testSeekingAfterALoadFailureCannotSaveAnUnheardPosition() async throws {
        changes.episodeOwner = "A"
        player.load(episode("one"), at: 31, play: true)
        let generation = try XCTUnwrap(standard.loadedGenerations.last)
        standard.callbacks.onFailed?(generation, URLError(.cannotDecodeContentData), Date())
        XCTAssertEqual((player.state["loaded"] as? [String: Any])?["status"] as? String, "failed")

        player.seek(to: 85)
        player.enterBackground()
        XCTAssertTrue(try journal("position").isEmpty)
        XCTAssertTrue(try journal("finished").isEmpty)
    }

    // iOS can report a pause just before it reports a network failure. Once
    // the listener has also paused, that failure must not cause an auto-resume.
    func testListenerPauseWinsOverAnImmediatelyFollowingNetworkFailure() async throws {
        player.load(episode("one"), at: 0, play: true)
        let generation = try play(standard, to: 39)
        player.enterBackground()
        let now = Date()
        standard.pause()
        standard.callbacks.onStatusChanged?(generation, .paused, false, true, now)
        player.lockScreen.use(.pause)
        player.networkChanged(isOnline: false)
        standard.callbacks.onFailed?(generation, URLError(.networkConnectionLost), now.addingTimeInterval(0.1))
        player.networkChanged(isOnline: true)

        XCTAssertEqual(standard.loadedGenerations, [generation])
        XCTAssertEqual((player.state["loaded"] as? [String: Any])?["status"] as? String, "paused")
        XCTAssertEqual(player.lockScreen.now?.position, 39)
        player.lockScreen.use(.play)
        XCTAssertEqual(standard.loadedPositions.last, 39)
        XCTAssertEqual(standard.loadedGenerations.count, 2)
    }

    func testLockedNextUsesThePrefetchedFileAndIgnoresThePreviousEnd() async throws {
        changes.episodeOwner = "A"
        player.setQueue([.init(item: episode("two"), position: 7)], known: [])
        player.load(episode("one"), at: 0, play: true)
        let generation = try play(standard, to: 95)
        let ahead = try XCTUnwrap(standard.prefetchedToken)
        player.enterBackground()
        player.lockScreen.use(.next)
        standard.callbacks.onEnded?(generation, Date())

        XCTAssertEqual(standard.promotedTokens, [ahead])
        XCTAssertEqual(player.loadedId, "two")
        XCTAssertEqual(standard.currentTime, 7)
        XCTAssertEqual(standard.transportStatus, .playing)
        XCTAssertEqual(try journal("taken").count, 1)
        XCTAssertTrue(try journal("finished").isEmpty)
    }

    func testAnExplicitPauseAtTheEndKeepsTheSuccessorSilent() async throws {
        changes.episodeOwner = "A"
        player.setQueue([.init(item: episode("two"), position: 7)], known: [])
        player.load(episode("one"), at: 0, play: true)
        let generation = try play(standard, to: 120)
        let ended = Date()
        standard.pause()
        standard.callbacks.onStatusChanged?(generation, .paused, false, true, ended)
        player.lockScreen.use(.pause)
        standard.callbacks.onEnded?(generation, ended)

        XCTAssertEqual(player.loadedId, "two")
        XCTAssertEqual(standard.transportStatus, .paused)
        XCTAssertEqual(try journal("finished").count, 1)
        player.lockScreen.use(.play)
        XCTAssertEqual(standard.transportStatus, .playing)
        XCTAssertEqual(standard.currentTime, 7)
    }
}
