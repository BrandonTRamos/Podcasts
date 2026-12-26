import UIKit

/// Downloads episodes with iOS's background transfers, which iOS does itself:
/// they carry on while the app is suspended or not running, wait for the
/// network, and go on by themselves after a dropped connection. Nothing here
/// waits for JavaScript, or needs the app's window.
///
/// `DownloadStore` keeps the records and the files, and decides what becomes
/// of each download. This passes on what iOS reports, and starts and cancels
/// iOS's tasks. docs/iphone/downloads.md has what iOS does and doesn't promise.
final class Downloader: NSObject, @unchecked Sendable {
    static let shared = Downloader()

    static let books = BookDownloads(
        root: URL.applicationSupportDirectory.appending(path: "BookDownloads"), protect: Downloader.protect,
        session: { Downloader.shared.session }, changed: {
            DispatchQueue.main.async { BooksPlugin.downloadsChanged() }
        }
    )

    typealias Answer = (Result<[String: Any], Error>) -> Void

    /// iOS knows the session by this between launches, so it can't change while anything is downloading.
    private static let identifier = "com.brandontramos.tincan.downloads"
    /// How long to gather up changes to how much has arrived, in seconds, before telling of them.
    private static let gathering: TimeInterval = 0.25

    /// All that can change is used on this queue alone. iOS reports on it too, so nothing it reports is ever dealt with
    /// at the same time as anything else, and each file is moved before iOS deletes it. Never wait for the main queue
    /// here, as it waits for this one, nor for any queue that can wait for either. `PlaybackLog`'s waits for neither.
    private let queue = DispatchQueue(label: "com.brandontramos.tincan.downloads")
    private let libraries = DownloadLibraries(
        in: URL.applicationSupportDirectory.appending(path: "ListenerDownloads"), protect: Downloader.protect
    )
    private var page: UUID?
    private var binding: String?
    private let legacy = DownloadStore(
        in: URL.applicationSupportDirectory.appending(path: "Downloads"), protect: Downloader.protect
    )
    private var events = WaitingEvents()
    private var reports = ReportWait()
    private var hasChecked = false
    private let verificationQueue = DispatchQueue(label: "com.brandontramos.tincan.verify", qos: .utility)
    private var checks: [(job: ReceiptCheck, done: DispatchGroup)] = []
    /// The check couldn't be done, and that has been written. It is tried again each time that the app is opened.
    private var checkHasFailed = false
    private var version = 0
    /// Only saves making a state that wouldn't be sent: it can be out of date (`isAway`).
    private var isInBackground = true
    private var willTell = false
    private static let maxConcurrentArtworkFetches = 3
    /// The episodes whose artwork is being fetched.
    private var fetching: [String: Task<Void, Never>] = [:]
    private var pendingArtwork: [(episode: String, address: URL)] = []
    /// Cached JSON objects for `download.wanted.details` so 250ms progress updates don't re-parse unchanged episodes.
    private var parsedDetails: [String: (details: Data, object: Any)] = [:]
    private var onChange: (@MainActor ([String: Any]) -> Void)?
    /// Resolves a prepared recording for a podcast download on behalf of the active Listener.
    @MainActor var downloadGrant: (@MainActor (PodcastRequest) async -> PreparedGrant?)?
    @MainActor var onRemoval: ((String) -> Void)?
    /// The app is in the background. Unlike the rest, this is the main queue's, and changes there as the app leaves or
    /// comes back. So what is about to be sent from there can't be sent in the background.
    @MainActor private var isAway = true
    @MainActor private lazy var observers = Observers()

    private lazy var session: URLSession = {
        let configuration = URLSessionConfiguration.background(withIdentifier: Self.identifier)
        // The listener is waiting for it.
        configuration.isDiscretionary = false
        configuration.sessionSendsLaunchEvents = true
        configuration.requestCachePolicy = .reloadIgnoringLocalCacheData
        configuration.httpCookieStorage = nil
        configuration.urlCredentialStorage = nil
        let reports = OperationQueue()
        reports.maxConcurrentOperationCount = 1
        reports.underlyingQueue = queue
        return URLSession(configuration: configuration, delegate: self, delegateQueue: reports)
    }()

    /// Takes up the downloads iOS has been doing. Call it once, each time the app launches, whatever the reason: iOS
    /// may have launched it to report on them, and does so once the session has been made.
    @MainActor
    func start() {
        moved(isAway: UIApplication.shared.applicationState == .background)
        observers.observe(UIApplication.didEnterBackgroundNotification, atOnce: true) { [weak self] _, _ in
            self?.moved(isAway: true)
        }
        observers.observe(UIApplication.willEnterForegroundNotification, atOnce: true) { [weak self] _, _ in
            self?.moved(isAway: false)
        }
        // iOS may launch us only to deliver a file. The task identifies
        // its own directory even before a listener has opened the app.
        _ = session
    }

    @MainActor
    private func moved(isAway: Bool) {
        self.isAway = isAway
        queue.async { self.isInBackground = isAway }
    }

    /// iOS has woken or launched the app to report on a session. It may suspend the app again once the handler is
    /// called, so that waits until all that it reports has been dealt with.
    func handleEvents(for identifier: String, _ handler: @escaping () -> Void) {
        guard identifier == Self.identifier else {
            handler()
            return
        }
        queue.async {
            self.record("woken for downloads", about: nil)
            self.callOnMain(self.events.given(handler))
        }
    }

    // MARK: - For JavaScript (`src/native/downloads.ts`). Each is answered on `queue`.

    func bindAccount(_ owner: String?, adoptLegacy: Bool, page: UUID, _ answer: @escaping Answer) {
        queue.async {
            answer(Result {
                guard page == self.page else { throw DownloadAccess.replaced }
                self.detach()
                try self.libraries.bind(owner)
                if adoptLegacy { try self.libraries.adoptLegacy(self.legacy) }
                if let store = self.libraries.active {
                    self.binding = UUID().uuidString
                    self.check(store)
                }
                return ["binding": self.binding ?? ""]
            })
        }
    }

    func clear(_ owner: String, page: UUID, _ answer: @escaping Answer) {
        queue.async {
            guard page == self.page else { return answer(.failure(DownloadAccess.replaced)) }
            self.detach()
            self.session.getAllTasks { tasks in
                self.queue.async {
                    answer(Result {
                        guard page == self.page else { throw DownloadAccess.replaced }
                        try self.libraries.clear(owner) { library in
                            for task in tasks where self.libraries.transfer(task.taskDescription)?.library == library {
                                task.cancel()
                            }
                        }
                        return [:]
                    })
                }
            }
        }
    }

    private func detach() {
        binding = nil
        for check in checks { check.done.leave() }
        checks.removeAll()
        for task in fetching.values { task.cancel() }
        fetching.removeAll()
        pendingArtwork.removeAll()
        parsedDetails.removeAll()
        reports = ReportWait()
        hasChecked = false
        checkHasFailed = false
    }

    private func current(_ id: String?) throws -> DownloadStore {
        guard let id, id == binding, let store = libraries.active else { throw DownloadAccess.replaced }
        return store
    }

    func read(_ id: String, _ answer: @escaping Answer) {
        queue.async { self.matchTasks(id) { answer(Result { try self.state(id) }) } }
    }

    func start(_ wanted: Download.Wanted, binding id: String, _ answer: @escaping Answer) {
        queue.async {
            do {
                self.check(try self.current(id))
                if self.checks.contains(where: { $0.job.episode == wanted.episode }) {
                    return answer(Result { try self.state(id) })
                }
                guard let request = try self.libraries.request(wanted) else {
                    return answer(Result { try self.state(id) })
                }
                Task { @MainActor in
                    let grant = await self.downloadGrant?(request)
                    self.queue.async {
                        answer(Result {
                            let store = try self.current(id)
                            try self.startTask(for: request, grant: grant, in: store)
                            return try self.state(id)
                        })
                    }
                }
            } catch {
                answer(.failure(error))
            }
        }
    }

    func remove(_ episode: String, binding id: String, _ answer: @escaping Answer) {
        queue.async {
            guard let store = try? self.current(id) else { return answer(.failure(DownloadAccess.replaced)) }
            self.check(store)
            do {
                if let removal = try self.libraries.remove(episode) {
                    self.tell(of: removal, for: episode)
                    DispatchQueue.main.async { self.onRemoval?(episode) }
                }
            } catch {
                self.record("download not removed", about: episode, ["error": .failure(Failure(error))])
                answer(.failure(error))
                return
            }
            self.changed()
            self.matchTasks(id) { answer(Result { try self.state(id) }) }
        }
    }

    func whenChanged(page: UUID, _ tell: @escaping @MainActor ([String: Any]) -> Void) {
        queue.async {
            self.page = page
            self.onChange = tell
        }
    }

    // MARK: - For the player

    /// Return immediately during account binding. Only the player selecting a
    /// suspect copy waits, and it takes priority over other queued checks.
    func verification(of episode: String) -> Task<Bool, Never>? {
        queue.sync {
            guard let id = binding, let index = checks.firstIndex(where: { $0.job.episode == episode }) else { return nil }
            let done = checks[index].done
            if index > 1 {
                let selected = checks.remove(at: index)
                checks.insert(selected, at: 1)
            }
            return Task {
                await withCheckedContinuation { result in
                    done.notify(queue: self.queue) { result.resume(returning: self.binding == id) }
                }
            }
        }
    }

    private func verifyNext() {
        guard let id = binding, let job = checks.first?.job else { return }
        verificationQueue.async {
            let verified = job.verify()
            self.queue.async {
                guard let store = try? self.current(id) else { return }
                let finished = self.checks.removeFirst()
                if let verified, store.accept(verified) {
                    self.record("download reverified", about: job.episode)
                } else {
                    self.record("download verification failed", about: job.episode)
                }
                finished.done.leave()
                self.arrived()
                self.verifyNext()
            }
        }
    }

    /// The episode's stored copy, if it has one now.
    func copy(of episode: String) -> DownloadCopy? {
        queue.sync { (try? current(binding))?.localCopy(of: episode) }
    }

    /// The picture at this address, if it was kept with a download.
    func artwork(at address: URL) -> URL? {
        queue.sync { (try? current(binding))?.artwork(at: address) }
    }

    // MARK: - Everything from here on is only called on `queue`, but `protect`

    private func startTask(for selection: PodcastRequest, grant: PreparedGrant?, in store: DownloadStore) throws {
        guard let (transfer, address, resumeData) = try libraries.startPodcast(selection, grant: grant) else {
            if selection.pin != nil { changed() }
            return
        }
        let name = transfer.task
        let task: URLSessionDownloadTask
        if let resumeData {
            task = session.downloadTask(withResumeData: resumeData)
        } else {
            var request = URLRequest(url: address)
            // Compressed, its length as sent would not be the file's.
            request.setValue("identity", forHTTPHeaderField: "Accept-Encoding")
            task = session.downloadTask(with: request)
        }
        task.taskDescription = transfer.description
        task.resume()
        store.hasStarted(name)
        record("download started", about: name.episode, ["resuming": .flag(resumeData != nil)])
        changed()
        fetchMissingArtwork(store)
    }

    /// Checks the records against the files, once, as soon as the records can be read. Before that, nothing is started
    /// or removed.
    private func check(_ store: DownloadStore) {
        guard !hasChecked else { return }
        let findings: [DownloadStore.Finding]
        do {
            findings = try store.check()
        } catch {
            if !checkHasFailed { record("downloads not checked", about: nil, ["error": .failure(Failure(error))]) }
            checkHasFailed = true
            return
        }
        hasChecked = true
        checks = store.receiptChecks().map { job in
            let done = DispatchGroup()
            done.enter()
            return (job, done)
        }
        verifyNext()
        for finding in findings {
            switch finding {
            case .recovered(let count):
                record("download records were damaged, so recovered", about: nil, ["downloads": .whole(count)])
            case .removed(let episode, let removal):
                tell(of: removal, for: episode, ["at": "launch"])
            case .stored(let episode, let bytes):
                let found: LogDetails = ["bytes": .whole(Int(clamping: bytes)), "at": "launch"]
                record("download finished", about: episode, found)
            case .deleted(let files, let bytes):
                record("left-over download files deleted", about: nil, sizes(files, bytes))
            case .leftAlone(let files, let bytes):
                record("download files with no record left alone", about: nil, sizes(files, bytes))
            }
        }
        changed()
    }

    private func sizes(_ files: Int, _ bytes: Int64) -> LogDetails {
        ["files": .whole(files), "bytes": .whole(Int(clamping: bytes))]
    }

    /// Checks iOS's tasks against the downloads: cancels each that nothing waits for, sees how far the rest have got,
    /// and looks for downloads with none.
    private func matchTasks(_ id: String, then: @escaping () -> Void) {
        session.getAllTasks { tasks in
            self.queue.async {
                if let store = try? self.current(id) {
                    self.check(store)
                    if (try? store.downloads()) != nil {
                        self.match(tasks, in: store)
                        let pending = Set(self.checks.map { $0.job.episode })
                        for episode in store.newlyLost(excluding: pending) { self.record("download lost", about: episode) }
                        self.fetchMissingArtwork(store)
                    }
                }
                then()
            }
        }
    }

    private func activeTask(_ task: URLSessionTask) -> DownloadTask? {
        guard let transfer = libraries.transfer(task.taskDescription), transfer.library == libraries.library else { return nil }
        return transfer.task
    }

    private func match(_ tasks: [URLSessionTask], in store: DownloadStore) {
        var names: Set<DownloadTask> = []
        for task in tasks {
            guard let name = activeTask(task) else { continue }
            names.insert(name)
            guard task.state == .running || task.state == .suspended else { continue }
            guard store.isWanted(name) else {
                task.cancel()
                continue
            }
            // The app ended before it could start it.
            if task.state == .suspended { task.resume() }
            store.received(task.countOfBytesReceived, atLeast: true, of: expected(task), for: name)
        }
        version += 1
        if reports.looked(missing: store.missing(from: names)) { waitForReports() }
    }

    private func waitForReports() {
        let id = binding
        queue.asyncAfter(deadline: .now() + ReportWait.time) {
            self.session.getAllTasks { tasks in
                self.queue.async {
                    guard let store = try? self.current(id) else { return }
                    let names = Set(tasks.compactMap(self.activeTask))
                    let (cutOff, waitAgain) = self.reports.timeIsUp(missing: store.missing(from: names))
                    for name in cutOff { self.tell(of: store.cutOff(name), for: name, ["why": "no-task"]) }
                    if waitAgain { self.waitForReports() }
                    // It may have settled now, which JavaScript waits for.
                    self.changed()
                }
            }
        }
    }

    /// Writes what a report from iOS came to in the playback log, and tells JavaScript of it.
    private func tell(of outcome: DownloadStore.Outcome, for name: DownloadTask, _ details: LogDetails) {
        guard let store = try? current(binding) else { return }
        switch outcome {
        case .stored(let bytes):
            let stored: LogDetails = ["bytes": .whole(Int(clamping: bytes))]
            record("download finished", about: name.episode, stored + details)
        case .interrupted:
            let kept: LogDetails = ["kept": .whole(Int(clamping: store.bytes(of: name)))]
            record("download interrupted", about: name.episode, kept + details)
        case .failed(let reason):
            let why: LogDetails = ["reason": .word(reason.word)]
            record("download failed", about: name.episode, why + details)
        case .waiting:
            record("download finished, but the records can't be read yet", about: name.episode, details)
        case .none:
            return
        }
        changed()
    }

    /// `was` is what it was as it was removed: one that was `downloading` or `interrupted` was cancelled.
    private func tell(of removal: DownloadStore.Removal, for episode: String, _ details: LogDetails = [:]) {
        let removed: LogDetails = [
            "was": .word(removal.was.word), "bytes": .whole(Int(clamping: removal.bytes))
        ]
        record("download removed", about: episode, removed + details)
    }

    private func record(_ what: StaticString, about episode: String?, _ details: LogDetails = [:]) {
        PlaybackLog.shared.record(what, about: .episode(episode), details)
    }

    private func expected(_ task: URLSessionTask) -> Int64? {
        task.countOfBytesExpectedToReceive > 0 ? task.countOfBytesExpectedToReceive : nil
    }

    private func changed() {
        version += 1
        tellJavaScript()
    }

    /// More has arrived, which comes too often to tell of each time.
    private func arrived() {
        version += 1
        guard !willTell else { return }
        willTell = true
        queue.asyncAfter(deadline: .now() + Self.gathering) {
            self.willTell = false
            self.tellJavaScript()
        }
    }

    private func tellJavaScript() {
        guard !isInBackground, let onChange, let binding, let state = try? state(binding) else { return }
        DispatchQueue.main.async {
            if !self.isAway { onChange(state) }
        }
    }

    /// As JavaScript is given it (`NativeDownloadsState`).
    private func state(_ id: String) throws -> [String: Any] {
        let store = try current(id)
        let list = try store.downloads()
        var activeIds = Set<String>(minimumCapacity: list.count)
        let pending = Set(checks.map { $0.job.attempt })
        let downloads = try list.map { download -> [String: Any] in
            let episodeId = download.wanted.episode
            activeIds.insert(episodeId)
            let episode: Any
            if let cached = parsedDetails[episodeId], cached.details == download.wanted.details {
                episode = cached.object
            } else {
                let parsed = try JSONSerialization.jsonObject(with: download.wanted.details)
                parsedDetails[episodeId] = (download.wanted.details, parsed)
                episode = parsed
            }
            let copy = store.verifiedFile(of: download)
            let isLost = download.state == .downloaded && copy == nil
            var state: [String: Any] = [
                "episode": episode,
                "status": pending.contains(download.attempt) ? "downloading" : (isLost ? "lost" : download.state.rawValue),
                "bytes": Int(clamping: download.bytes)
            ]
            if download.state == .interrupted, download.startsAgain == true { state["startAgain"] = true }
            if let total = download.total { state["total"] = Int(clamping: total) }
            if let reason = download.reason { state["reason"] = reason.rawValue }
            if let copy { state["url"] = copy.absoluteString }
            return state
        }
        if parsedDetails.count > activeIds.count {
            parsedDetails = parsedDetails.filter { activeIds.contains($0.key) }
        }
        return ["binding": id, "version": version, "settled": reports.isSettled, "downloads": downloads]
    }

    /// Keeps each download's picture beside it, for the lock screen to show with no network. One that can't be fetched
    /// is tried again as the app is next opened, and takes nothing away from its download.
    private func fetchMissingArtwork(_ store: DownloadStore) {
        let queued = Set(pendingArtwork.map(\.episode))
        for (episode, address) in store.missingArtwork() where fetching[episode] == nil && !queued.contains(episode) {
            pendingArtwork.append((episode, address))
        }
        drainArtworkFetches(store)
    }

    private func drainArtworkFetches(_ store: DownloadStore) {
        // Met here on `queue`, and next inside `queue.async`: never from the task between them.
        nonisolated(unsafe) let store = store
        while fetching.count < Self.maxConcurrentArtworkFetches, !pendingArtwork.isEmpty {
            let (episode, address) = pendingArtwork.removeFirst()
            guard fetching[episode] == nil else { continue }
            let id = binding
            fetching[episode] = Task {
                let picture = await ArtworkFile.fetch(address).flatMap(ArtworkFile.jpeg)
                queue.async {
                    guard let current = try? self.current(id), current === store else { return }
                    self.fetching[episode] = nil
                    if let picture { store.keepArtwork(picture, for: episode) }
                    self.drainArtworkFetches(store)
                }
            }
        }
    }

    /// Until migration, an untagged task can finish only in the old folder.
    /// An inactive library may receive a file, never a player lookup or log entry.
    private func destination(_ task: URLSessionTask) -> (DownloadStore, DownloadTask)? {
        if let transfer = libraries.transfer(task.taskDescription) {
            guard let store = libraries.forReport(transfer) else { return nil }
            return (store, transfer.task)
        }
        guard let name = DownloadTask(task.taskDescription), UUID(uuidString: name.attempt) != nil else { return nil }
        _ = try? legacy.downloads()
        return (legacy, name)
    }

    private func callOnMain(_ handlers: [() -> Void]) {
        guard !handlers.isEmpty else { return }
        DispatchQueue.main.async { handlers.forEach { $0() } }
    }

    /// It can be used while the phone is locked, once it has been unlocked since it was started, and is left out of
    /// backups. Moving or replacing a file can lose either.
    private static func protect(_ file: URL) {
        do {
            try FileManager.default.setAttributes(
                [.protectionKey: FileProtectionType.completeUntilFirstUserAuthentication], ofItemAtPath: file.path
            )
            var values = URLResourceValues()
            values.isExcludedFromBackup = true
            var file = file
            try file.setResourceValues(values)
        } catch {
            PlaybackLog.shared.record(
                "download file not protected", about: .episode(nil), ["error": .failure(Failure(error))]
            )
        }
    }
}

// MARK: - What iOS reports, on `queue`

extension Downloader: URLSessionDownloadDelegate {
    func urlSession(
        _ session: URLSession, downloadTask: URLSessionDownloadTask, didWriteData bytesWritten: Int64,
        totalBytesWritten: Int64, totalBytesExpectedToWrite: Int64
    ) {
        if let book = BookDownloads.transfer(downloadTask.taskDescription) {
            return Self.books.received(book, bytes: totalBytesWritten)
        }
        guard let name = activeTask(downloadTask), let store = try? current(binding),
              store.isWanted(name) else { return }
        store.received(
            totalBytesWritten, of: totalBytesExpectedToWrite > 0 ? totalBytesExpectedToWrite : nil, for: name
        )
        arrived()
    }

    /// The file can have changed on its host since, and then this is from the start.
    func urlSession(
        _ session: URLSession, downloadTask: URLSessionDownloadTask, didResumeAtOffset fileOffset: Int64,
        expectedTotalBytes: Int64
    ) {
        guard let name = activeTask(downloadTask), let store = try? current(binding),
              store.isWanted(name) else { return }
        store.received(fileOffset, of: expectedTotalBytes > 0 ? expectedTotalBytes : nil, for: name)
        record("download resumed", about: name.episode, ["from": .whole(Int(clamping: fileOffset))])
        changed()
    }

    /// iOS deletes the file as this returns, so it is moved before then.
    func urlSession(
        _ session: URLSession, downloadTask: URLSessionDownloadTask, didFinishDownloadingTo location: URL
    ) {
        if let book = BookDownloads.transfer(downloadTask.taskDescription) {
            if let response = downloadTask.response as? HTTPURLResponse {
                Self.books.finished(book, file: location, response: response)
                if response.statusCode == 401 || response.statusCode == 403 {
                    let authorization = downloadTask.originalRequest?.value(forHTTPHeaderField: "Authorization")
                    Task {
                        await BooksPlugin.books.rejectedDownload(book, authorization: authorization, status: response.statusCode)
                    }
                }
            }
            return
        }
        guard let (store, name) = destination(downloadTask),
              let response = downloadTask.response as? HTTPURLResponse else { return }
        let outcome = store.finished(name, file: location, answer: DownloadAnswer(response))
        guard store === libraries.active else { return }
        tell(of: outcome, for: name, ["status": .whole(response.statusCode)])
        // Another try at it may have been started meanwhile. This cancels that.
        if case .stored = outcome, let binding { matchTasks(binding) {} }
    }

    /// With no error, the file has been dealt with above, whatever the host answered with.
    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        if let book = BookDownloads.transfer(task.taskDescription) {
            return Self.books.ended(book, error: error, request: task.originalRequest)
        }
        guard let (store, name) = destination(task) else { return }
        guard let error else {
            let outcome = store.ended(name)
            if store === libraries.active { tell(of: outcome, for: name, ["why": "no-file"]) }
            return
        }
        let failure = Failure(error)
        let urlError = error as? URLError
        let outcome = store.stopped(
            name, failure, isCancelled: urlError?.code == .cancelled, bytes: task.countOfBytesReceived,
            resumeData: (error as NSError).userInfo[NSURLSessionDownloadTaskResumeData] as? Data
        )
        guard store === libraries.active else { return }
        var details: LogDetails = ["error": .failure(failure)]
        if let reason = urlError?.backgroundTaskCancelledReason {
            // 0 is that the listener closed the app from the app switcher, 1 that Background App Refresh is off, and 2
            // that the phone was short of something.
            details.add("cancelled", .whole(reason.rawValue))
        }
        tell(of: outcome, for: name, details)
    }

    func urlSessionDidFinishEvents(forBackgroundURLSession session: URLSession) {
        callOnMain(events.delivered())
    }
}
