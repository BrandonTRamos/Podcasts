import Foundation

/// What is loaded: an episode or a book.
enum PlayedRecording {
    case episode(QueuePlayer.Item)
    case book(BookPlayback)

    var episode: QueuePlayer.Item? {
        if case .episode(let item) = self { return item }
        return nil
    }
    var book: BookPlayback? {
        if case .book(let book) = self { return book }
        return nil
    }
}

/// The file of the recording that `QueuePlayer` has loaded: finds it, chooses between the stored copy and the
/// stream, gives it to the engine, and fetches the next episode's ahead. When one fails or stops, this says what
/// is to be done, and waits before it is loaded again.
///
/// `EpisodeSource` picks the file and `Recovery` decides on a failure, where both are unit tested. `QueuePlayer`
/// has the rest: where the recording is, whether it is wanted, and starting and stopping it. What this needs to
/// know of that, or has to say, goes through `Owner`. Nothing here waits for JavaScript, starts playback, or
/// changes the place.
@MainActor
final class RecordingFile {
    struct Owner {
        /// Where the recording is, in seconds.
        let position: @MainActor () -> Double
        /// It is wanted, and isn't playing.
        let isWaiting: @MainActor () -> Bool
        /// Episodes are played in order, so nothing is streamed offline, or tried again unasked.
        let isInOrder: @MainActor () -> Bool
        /// The engine has just been given the file, to start from here.
        let onLoad: @MainActor (_ start: Double) -> Void
        /// A book's file had to be asked for, and has now been loaded.
        let onOpen: @MainActor () -> Void
        /// There is no file to load.
        let onFail: @MainActor (Error) -> Void
        /// A wait is over, and the file should be loaded afresh. Given what to say in the log.
        let onLoadAgain: @MainActor (_ line: StaticString) -> Void
        /// A file that has stopped was looked at, and left alone.
        let onLeftStopped: @MainActor () -> Void
    }

    private struct Current {
        let recording: PlayedRecording
        /// Which of its files that is.
        var source: EpisodeSource
        /// Whether an engine currently holds loaded media for this episode (false after failure before retry).
        var hasMedia = false
        /// Monotonic generation token from `DualEngineCoordinator` for the currently active engine load.
        var generation = 0
        /// That file has been ready to play.
        var hasBeenReady = false
        var recovery = Recovery()
        var selection = Selection.unresolved
        // A paused launch cue can reach the player before its account check.
        var awaitingAccess = false
        // A transport pause clears both engines' waiting signals. Remember the
        // stall until sound resumes or a new source takes over.
        var ranOutOfAudio = false
        // The original journal position can survive a switch to the publisher.
        var protectedPosition: Double?
    }

    private enum Selection {
        case unresolved, enclosure, publisherOnly
        case prepared(PinnedStream)
        case pinnedCopy(PlaybackEngineSource)

        var isPinned: Bool {
            switch self {
            case .prepared, .pinnedCopy: return true
            default: return false
            }
        }

        var pin: PinnedStream? {
            if case .prepared(let pin) = self { return pin }
            return nil
        }

        var acceptsCopy: Bool {
            switch self {
            case .prepared, .publisherOnly: return false
            case .unresolved, .enclosure, .pinnedCopy: return true
            }
        }
    }

    private final class PinnedStream {
        enum Phase { case opening, playing, renewing, retrying }
        let stream: PreparedStream
        var phase: Phase

        init(_ stream: PreparedStream, phase: Phase) {
            self.stream = stream
            self.phase = phase
        }
    }

    /// The next episode's file, prefetched by the active engine after the loaded one.
    private struct Ahead {
        let item: QueuePlayer.Item
        /// Which of the episode's files it is.
        let source: EpisodeSource
        let manifest: PreparedManifest?
        /// Token matching the engine's prefetched item.
        let token: Int
        /// Where the file was moved to, in seconds.
        let position: Double
    }

    var isOnline = true

    private let coordinator: DualEngineCoordinator
    private let downloads: Downloader
    private let log: PlaybackLog
    private let bookStream: (String, String) async throws -> RangeStream
    private let prepared: PreparedAccess
    private let owner: Owner
    private var current: Current?
    private var ahead: Ahead?
    private var nextAheadToken = 0
    private var resolving: Task<Void, Never>?
    /// Loads a failed file afresh when its wait runs out.
    private var retry: DispatchWorkItem?
    /// Loads a file afresh that has stopped for too long.
    private var stuck: DispatchWorkItem?

    init(coordinator: DualEngineCoordinator, downloads: Downloader, log: PlaybackLog,
         bookStream: @escaping (String, String) async throws -> RangeStream, prepared: PreparedAccess, owner: Owner) {
        self.coordinator = coordinator
        self.downloads = downloads
        self.log = log
        self.bookStream = bookStream
        self.prepared = prepared
        self.owner = owner
        downloads.onRemoval = { [weak self] id in
            guard let self, let ahead = self.ahead, ahead.item.id == id, ahead.source.isCopy else { return }
            self.removeAhead()
        }
    }

    /// Another recording takes the place of the one loaded, or none does. It has no file yet. The one fetched ahead
    /// is kept, as it can be this one's (`takeAhead`).
    func replace(with recording: PlayedRecording?) {
        resolving?.cancel()
        resolving = nil
        current = recording.map { Current(recording: $0, source: EpisodeSource(stream: $0.episode?.url)) }
    }

    /// Reuse the exact grant and its version-checked renewal, even after a new analysis
    /// is published. A failed replay must never fall through to the publisher at this time.
    func pinForReplay(_ source: PlaybackEngineSource) {
        if let stream = source.prepared { resume(stream) }
        else { current?.selection = .pinnedCopy(source) }
    }

    func resume(_ stream: PreparedStream?) {
        guard let stream else { return }
        current?.selection = .prepared(PinnedStream(stream, phase: .playing))
    }

    // MARK: - The file loaded

    var hasMedia: Bool { current?.hasMedia == true }
    var hasBeenReady: Bool { current?.hasBeenReady == true }
    var isCopy: Bool { current?.selection.pin == nil && current?.source.isCopy == true }
    /// Which load this is, to tell what an engine says of it from what it says of another. Nil with nothing loaded.
    var generation: Int? { current?.generation }

    /// It has no file that could play, and none is on its way.
    var needsLoading: Bool { resolving == nil && (!hasMedia || coordinator.hasFailedLoad) }

    /// Only the active native store can supply a file, including the next
    /// episode while the page is asleep. A stale page may still know its URL.
    private var local: DownloadCopy? {
        guard let current, current.selection.acceptsCopy, let episode = current.recording.episode,
              let copy = downloads.copy(of: episode.id) else { return nil }
        // A new edited download can't take over an enclosure already in use.
        if case .enclosure = current.selection, copy.manifest != nil { return nil }
        return copy
    }
    var storedCopy: URL? { local?.url }

    /// Back up from the last audible sample, even if this file had a long closing ad.
    func fitting(_ seconds: Double, afterEarlyEnd: Bool = false) -> Double {
        let length = coordinator.editedDuration ?? .nan
        let time = coordinator.editedTime(forSource: seconds)
        let target = afterEarlyEnd ? Place.broughtBack(time, length: length) : Place.fitting(time, length: length)
        if time == target { return seconds }
        return coordinator.sourceTime(forEdited: target)
    }

    /// The worker retimes embedded chapter markers. The journal, published
    /// chapters and the rest of the app all use the source clock.
    func sourceChapters(_ found: [FoundChapter]) -> [EmbeddedChapter] {
        EmbeddedChapters.reported(found).map {
            EmbeddedChapter(start: coordinator.sourceTime(forEdited: $0.start), title: $0.title)
        }
    }

    /// There is now a stored copy to play in place of the stream.
    var shouldChangeToCopy: Bool {
        hasMedia && current?.selection.isPinned == false && current?.source.shouldChange(to: storedCopy) == true
    }

    var protectedPosition: Double? { current?.protectedPosition }
    var offersPublisher: Bool {
        if case .pinnedCopy(let source)? = current?.selection { return source.manifest?.version == 2 }
        return current?.selection.pin.map { $0.phase != .opening } == true
    }

    func selectPublisher() {
        current?.selection = .publisherOnly
        if protectedPosition == nil { current?.protectedPosition = 0 }
        current?.recovery = Recovery()
    }

    /// Only a Listener's Play can reconsider a silent stream. A late eligibility
    /// check never interrupts sound, and a failed lookup is not repeated.
    func reselectOnPlay() -> Bool {
        guard var next = current, let item = next.recording.episode, resolving == nil, !isCopy else { return false }
        // A real Play consumes the cue even if the first audio callback hasn't
        // arrived yet. A later preference change must leave that play alone.
        current?.awaitingAccess = false
        if isOnline {
            guard case .enclosure = next.selection, next.awaitingAccess, prepared.canOpen else { return false }
        } else {
            guard !hasMedia || next.ranOutOfAudio || coordinator.isOutOfAudio || coordinator.hasFailedLoad,
                  let copy = downloads.copy(of: item.id) else { return false }
            switch next.selection {
            case .publisherOnly, .enclosure: break
            case .prepared(let pin) where pin.stream.manifest == copy.manifest: break
            default: return false
            }
        }
        next.awaitingAccess = false
        next.selection = .unresolved
        next.recovery = Recovery()
        next.source = EpisodeSource(stream: item.url)
        current = next
        return true
    }

    /// Retry the same bytes once per interruption. A failed first open has no audible position to lose.
    func retryPrepared() -> Bool {
        guard let pin = current?.selection.pin else { return false }
        switch pin.phase {
        case .opening: selectPublisher()
        case .playing: pin.phase = .renewing
        case .renewing, .retrying: return false
        }
        return true
    }

    /// Loads the recording's file, to start from where the recording is: its stored copy if it has one, and its
    /// stream otherwise. Any file it had has been removed.
    func load(resetFallback: Bool) {
        guard let recording = current?.recording else { return }
        current?.hasBeenReady = false
        if let book = recording.book {
            let id = book.metadata.id, owner = book.owner
            resolving = Task { [weak self, bookStream] in
                do {
                    let stream = try await bookStream(id, owner)
                    guard !Task.isCancelled, let self else { return }
                    self.resolving = nil
                    self.install(PlaybackEngineSource(book: stream), resetFallback: resetFallback)
                    self.owner.onOpen()
                } catch {
                    guard !Task.isCancelled else { return }
                    self?.resolving = nil
                    self?.owner.onFail(error)
                }
            }
            return
        }
        if let pin = current?.selection.pin {
            let stream = pin.stream
            if pin.phase == .renewing {
                resolving = Task { [weak self] in
                    do {
                        try await stream.refresh()
                        guard !Task.isCancelled, let self else { return }
                        self.resolving = nil
                        pin.phase = .retrying
                        self.install(PlaybackEngineSource(prepared: stream), resetFallback: resetFallback)
                        self.owner.onOpen()
                    } catch {
                        guard !Task.isCancelled else { return }
                        self?.resolving = nil
                        self?.owner.onFail(error)
                    }
                }
            } else {
                install(PlaybackEngineSource(prepared: stream), resetFallback: resetFallback)
            }
            return
        }
        if current?.selection.acceptsCopy == true, let id = recording.episode?.id,
           let verification = downloads.verification(of: id) {
            resolving = Task { [weak self] in
                let stillBound = await verification.value
                guard !Task.isCancelled, let self else { return }
                self.resolving = nil
                guard stillBound else { return }
                self.load(resetFallback: resetFallback)
                if self.resolving == nil { self.owner.onOpen() }
            }
            return
        }
        let stored = local
        let copy = stored?.url
        if case .unresolved? = current?.selection, isOnline, prepared.canOpen,
           current?.source.shouldChange(to: copy) == false, let id = recording.episode?.id {
            resolving = Task { [weak self, prepared] in
                let stream = await prepared.open(id)
                guard !Task.isCancelled, let self else { return }
                self.resolving = nil
                // A verified copy may have completed during the lookup. Give it
                // priority on this selection, then keep the chosen version.
                if self.current?.source.shouldChange(to: self.storedCopy) == false {
                    if let stream, self.isOnline, self.prepared.canOpen {
                        let original = self.owner.position()
                        self.current?.selection = .prepared(PinnedStream(stream, phase: .opening))
                        self.current?.protectedPosition = original
                    } else {
                        self.current?.selection = .enclosure
                    }
                }
                self.load(resetFallback: resetFallback)
                if self.resolving == nil { self.owner.onOpen() }
            }
            return
        }
        guard let url = current?.source.choose(copy: copy) else {
            owner.onFail(URLError(.badURL))
            return
        }
        if !isCopy, case .unresolved? = current?.selection {
            current?.selection = .enclosure
            current?.awaitingAccess = true
        }
        if owner.isInOrder() && !isOnline && !isCopy {
            owner.onFail(URLError(.notConnectedToInternet))
            return
        }
        install(PlaybackEngineSource(url: url, isCopy: isCopy, manifest: stored?.manifest), resetFallback: resetFallback)
    }

    private func install(_ source: PlaybackEngineSource, resetFallback: Bool) {
        if case .pinnedCopy(let pin)? = current?.selection, pin.manifest != source.manifest || pin.url != source.url {
            owner.onFail(URLError(.fileDoesNotExist))
            return
        }
        let start = owner.position()
        current?.ranOutOfAudio = false
        let result = coordinator.load(
            source: source,
            at: start,
            resetFallback: resetFallback
        )
        current?.hasMedia = true
        current?.generation = result.generation
        owner.onLoad(start)
    }

    /// Stops the active engine and releases its media. Told of nothing more, it can't fail later.
    func remove() {
        resolving?.cancel()
        resolving = nil
        ahead = nil
        current?.hasMedia = false
        coordinator.unload()
    }

    /// The other engine has taken over the same file.
    func switchedEngine(to generation: Int) {
        ahead = nil
        current?.ranOutOfAudio = false
        current?.hasMedia = true
        current?.generation = generation
        current?.hasBeenReady = false
    }

    /// The engine says that this file is ready to play. Returns whether that is news of the one loaded.
    func becameReady(generation: Int) -> Bool {
        guard generation == current?.generation, current?.hasBeenReady == false else { return false }
        current?.recovery.becameReady()
        current?.hasBeenReady = true
        return true
    }

    // MARK: - The next one, fetched ahead

    /// Has the active engine fetch the next episode's file as the loaded one nears its end. It doesn't change what
    /// plays. `next` is the episode that follows, and `due` is the same one once it is time to fetch it. Returns the
    /// ID of one that has no file to fetch, for the queue not to ask for it again.
    func fetchAhead(_ due: UpcomingQueue<QueuePlayer.Item>.Entry?, next: QueuePlayer.Item?) -> String? {
        guard coordinator.supportsPrefetch, hasMedia, hasBeenReady, coordinator.hasLoadedMedia else { return nil }
        // Something else is next now. If only its place or its copy has changed, that is seen to when its turn comes.
        if let ahead, !isSame(ahead.item, as: next) { removeAhead() }
        guard ahead == nil, let due else { return nil }
        // A prefetched enclosure would bypass the authorized choice when the queue advances.
        guard !prepared.canOpen || downloads.copy(of: due.item.id) != nil else { return nil }
        return fetch(due, from: EpisodeSource(stream: due.item.url))
    }

    private func fetch(_ entry: UpcomingQueue<QueuePlayer.Item>.Entry, from source: EpisodeSource) -> String? {
        var source = source
        let stored = downloads.copy(of: entry.item.id)
        guard let url = source.choose(copy: stored?.url) else {
            // It fails when its turn comes, as any other does.
            return entry.item.id
        }
        guard !owner.isInOrder() || isOnline || source.isCopy else { return nil }
        let start = entry.position.isFinite ? max(entry.position, 0) : 0
        nextAheadToken += 1
        let token = nextAheadToken
        let engineSource = PlaybackEngineSource(url: url, isCopy: source.isCopy, manifest: stored?.manifest)
        guard coordinator.prefetchNext(source: engineSource, at: start, token: token) else { return nil }
        ahead = Ahead(item: entry.item, source: source, manifest: engineSource.manifest, token: token, position: start)
        log.record("fetching ahead", about: .episode(entry.item.id), [
            "from": source.isCopy ? "stored" : "stream", "at": .seconds(start)
        ])
        return nil
    }

    private func isSame(_ item: QueuePlayer.Item, as other: QueuePlayer.Item?) -> Bool {
        item.id == other?.id && item.url == other?.url
    }

    func removeAhead() {
        guard ahead != nil else { return }
        ahead = nil
        coordinator.clearPrefetchedNext()
    }

    /// Its copy has been removed, and may take up its space for as long as it is open.
    func removeAheadIfCopyIsGone() {
        if let ahead, ahead.source.isCopy, downloads.copy(of: ahead.item.id) == nil { removeAhead() }
    }

    /// Makes the file fetched ahead the loaded episode's, if it is the one to play and hasn't failed. If not, it is to
    /// be loaded afresh, and this returns nil. The player is paused, and stays so. `isAtStart` is whether there is
    /// nowhere to move to first. `ready` is there if it is ready already: it may have been for some time.
    func takeAhead() -> (generation: Int, isAtStart: Bool, ready: PlaybackEngineReadyInfo?)? {
        // A stored copy can have come, or gone, since it was fetched.
        let stored = local
        let copy = stored?.url
        guard let fetched = ahead, !prepared.canOpen || fetched.source.isCopy,
              isSame(fetched.item, as: current?.recording.episode),
              !owner.isInOrder() || isOnline || fetched.source.isCopy,
              let url = fetched.source.current, !fetched.source.shouldChange(to: copy),
              copy != nil || !fetched.source.isCopy else { return nil }
        let engineSource = PlaybackEngineSource(url: url, isCopy: fetched.source.isCopy, manifest: stored?.manifest)
        // Download again can reuse the path while the engine still holds the old file.
        guard fetched.manifest == engineSource.manifest else { return nil }
        let currentPosition = owner.position()
        guard let promoted = coordinator.promotePrefetchedNext(
            token: fetched.token,
            source: engineSource,
            at: currentPosition
        ) else {
            return nil
        }
        ahead = nil
        current?.selection = fetched.source.isCopy ? .unresolved : .enclosure
        current?.source = fetched.source
        current?.hasMedia = true
        current?.generation = promoted.generation
        return (
            promoted.generation, currentPosition == 0 && fetched.position == 0,
            promoted.promoted.isReady ? promoted.promoted.readyInfo : nil
        )
    }

    /// The next episode's file failed before its turn. It hasn't been played, so it is neither finished nor passed
    /// over: its file is loaded afresh once it is its turn. It is fetched ahead again if its stream is still to be
    /// tried, or once the network is back. Returns the ID of one not to be fetched again before then.
    func aheadFailed(
        token: Int, error: Error?, at: Date, next: UpcomingQueue<QueuePlayer.Item>.Entry?
    ) -> String? {
        guard let failed = ahead, failed.token == token else { return nil }
        log.record("failed ahead", at: at, about: .episode(failed.item.id), [
            "error": .failure(Failure(error)), "online": .flag(isOnline)
        ])
        removeAhead()
        var source = failed.source
        if source.neverBecameReady(), hasMedia, coordinator.hasLoadedMedia,
           let next, isSame(failed.item, as: next.item) {
            return fetch(next, from: source)
        }
        return failed.item.id
    }

    // MARK: - A file that fails

    /// Gives up on a stored copy that has failed and was never ready, so that the stream is loaded in its place. A host
    /// can send something that can't be played as a file. Its stream may still play. Returns false if it is no
    /// such copy.
    func gaveUpOnCopy(after failure: Failure) -> Bool {
        if case .pinnedCopy? = current?.selection { return false }
        return !failure.isRestart && !hasBeenReady && current?.source.neverBecameReady() == true
    }

    /// The file failed to load, or to play on. If it is to be tried again, that is after a wait, which starts now.
    func failed(_ error: Error?, isWanted: Bool) -> Recovery.Step {
        guard var current else { return .whenPlayed }
        let step: Recovery.Step
        if current.selection.isPinned {
            step = .giveUp
        } else if current.recording.book != nil {
            step = current.recovery.bookFailed(error as? BookStreamError, wanted: isWanted)
        } else if owner.isInOrder() {
            // Keep the checkpoint and wait for an explicit Retry or Next, even after reconnect.
            step = .giveUp
        } else {
            let isNetwork = current.source.isNetworkAtFault(for: Failure(error), isOnline: isOnline)
            step = current.recovery.failed(wanted: isWanted, network: isNetwork)
        }
        self.current = current
        if case .tryAgain(let seconds) = step {
            retry = after(seconds) { $0.owner.onLoadAgain("trying again") }
        }
        return step
    }

    /// It failed, and is waiting to be loaded afresh.
    var willTryAgain: Bool { retry != nil }

    func cancelRetry() {
        retry?.cancel()
        retry = nil
    }

    /// The listener has asked for it again, so it is dealt with from the start.
    func forgetFailures() {
        if let pin = current?.selection.pin, pin.phase != .opening { pin.phase = .renewing }
        current?.recovery = Recovery()
    }

    /// Native code moved on to it (`Recovery.isMovedOnTo`).
    func wasMovedOnTo() {
        current?.recovery.isMovedOnTo = true
    }

    func stalled() { current?.ranOutOfAudio = true }

    /// Sound can start just before a failure, before the first periodic position report.
    func started() {
        current?.ranOutOfAudio = false
        current?.awaitingAccess = false
        current?.protectedPosition = nil
        if let pin = current?.selection.pin, pin.phase == .opening { pin.phase = .playing }
        if case .unresolved? = current?.selection, let source = coordinator.activeSource,
           source.isCopy, source.manifest?.version == 2 { current?.selection = .pinnedCopy(source) }
    }

    /// It is playing, and has got to here.
    func played(to position: Double) {
        started()
        current?.selection.pin?.phase = .playing
        current?.recovery.played(to: position)
    }

    // MARK: - A file that stops without failing

    /// While the file has stopped, waits to load it afresh. The player usually carries on by itself before then.
    func watchForStuck(wait: TimeInterval? = nil) {
        guard owner.isWaiting(), retry == nil, let usual = current?.recovery.stuckWait else {
            cancelStuck()
            return
        }
        if wait == nil, stuck != nil { return }
        stuck?.cancel()
        stuck = after(wait ?? usual) { $0.wasStuck() }
    }

    func cancelStuck() {
        stuck?.cancel()
        stuck = nil
    }

    private func wasStuck() {
        stuck = nil
        // With no network there is nothing to load from: it is looked at again when the network is back.
        guard isOnline, owner.isWaiting(), retry == nil else {
            owner.onLeftStopped()
            return
        }
        current?.recovery.wasStuck()
        owner.onLoadAgain("stuck, so loading again")
    }

    private func after(
        _ seconds: TimeInterval, _ action: @escaping @MainActor (RecordingFile) -> Void
    ) -> DispatchWorkItem {
        let work = DispatchWorkItem { [weak self] in
            MainActor.assumeIsolated { if let self { action(self) } }
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + seconds, execute: work)
        return work
    }
}
