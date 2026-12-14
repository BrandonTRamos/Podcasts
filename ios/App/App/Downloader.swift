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

    typealias Answer = (Result<[String: Any], Error>) -> Void

    /// iOS knows the session by this between launches, so it can't change while anything is downloading.
    private static let identifier = "com.brandontramos.tincan.downloads"
    /// How long to gather up changes to how much has arrived, in seconds, before telling of them.
    private static let gathering: TimeInterval = 0.25

    /// All that can change is used on this queue alone. iOS reports on it too, so nothing it reports is ever dealt with
    /// at the same time as anything else, and each file is moved before iOS deletes it. Never wait for the main queue
    /// here, as it waits for this one, nor for any queue that can wait for either. `PlaybackLog`'s waits for neither.
    private let queue = DispatchQueue(label: "com.brandontramos.tincan.downloads")
    // The one OS session can report for any number of closed libraries. A task's own partition, never
    // whoever is signed in when it finishes, determines where its audio and resume data go.
    private var selected: String?
    private var generation: String?
    private var stores: [String: DownloadStore] = [:]
    private var store: DownloadStore { storage(selected ?? "Unbound") }

    private func storage(_ key: String) -> DownloadStore {
        if let existing = stores[key] { return existing }
        let root = URL.applicationSupportDirectory
        let folder = key == "legacy" ? root : root.appending(path: "Listeners/\(key)")
        let created = DownloadStore(in: folder.appending(path: "Downloads"), protect: Downloader.protect)
        stores[key] = created
        return created
    }

    func select(_ key: String?, generation: String?) {
        queue.sync {
            guard self.generation != generation || selected != key else { return }
            self.generation = generation
            selected = key
            reports = ReportWait()
            hasChecked = false
            checkHasFailed = false
            if key != nil { check() }
        }
    }

    private var events = WaitingEvents()
    private var reports = ReportWait()
    private var hasChecked = false
    /// The check couldn't be done, and that has been written. It is tried again each time that the app is opened.
    private var checkHasFailed = false
    private var version = 0
    /// Only saves making a state that wouldn't be sent: it can be out of date (`isAway`).
    private var isInBackground = true
    private var willTell = false
    /// The episodes whose artwork is being fetched.
    private var fetching: Set<String> = []
    private var onChange: (@MainActor ([String: Any]) -> Void)?
    /// The app is in the background. Unlike the rest, this is the main queue's, and changes there as the app leaves or
    /// comes back. So what is about to be sent from there can't be sent in the background.
    @MainActor private var isAway = true
    @MainActor private lazy var observers = Observers()

    private lazy var session: URLSession = {
        let configuration = URLSessionConfiguration.background(withIdentifier: Self.identifier)
        // The listener is waiting for it.
        configuration.isDiscretionary = false
        configuration.sessionSendsLaunchEvents = true
        configuration.urlCache = nil
        configuration.httpCookieStorage = nil
        configuration.urlCredentialStorage = nil
        configuration.requestCachePolicy = .reloadIgnoringLocalCacheData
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
        // Connect before any window exists. Legacy work stays quarantined until its listener is proved.
        queue.async { _ = self.session }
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

    func read(_ answer: @escaping Answer) {
        queue.async {
            let issued = self.generation
            self.matchTasks { self.reply(answer, issued: issued) }
        }
    }

    func start(_ wanted: Download.Wanted, _ answer: @escaping Answer) {
        queue.async {
            guard self.selected != nil else { return answer(.failure(LibraryFiles.Conflict.ownership)) }
            self.check()
            answer(Result {
                try self.startTask(for: wanted)
                return try self.state()
            })
        }
    }

    func remove(_ episode: String, _ answer: @escaping Answer) {
        queue.async {
            guard self.selected != nil else { return answer(.failure(LibraryFiles.Conflict.ownership)) }
            self.check()
            do {
                if let removal = try self.store.remove(episode) { self.tell(of: removal, for: episode) }
            } catch {
                self.record("download not removed", about: episode, ["error": .failure(Failure(error))])
                answer(.failure(error))
                return
            }
            self.changed()
            // This cancels its task, as nothing waits for that any more.
            let issued = self.generation
            self.matchTasks { self.reply(answer, issued: issued) }
        }
    }

    private func reply(_ answer: Answer, issued: String?) {
        guard issued != nil, issued == generation else { return answer(.failure(LibraryFiles.Conflict.ownership)) }
        answer(Result { try state() })
    }

    /// Calls this with the state as it changes, but never in the background.
    func whenChanged(_ tell: @escaping @MainActor ([String: Any]) -> Void) {
        queue.async { self.onChange = tell }
    }

    // MARK: - For the player

    /// The episode's stored copy, if it has one now.
    func copy(of episode: String) -> URL? {
        queue.sync { selected == nil ? nil : store.copy(of: episode) }
    }

    /// The picture at this address, if it was kept with a download.
    func artwork(at address: URL) -> URL? {
        queue.sync { selected == nil ? nil : store.artwork(at: address) }
    }

    // MARK: - Everything from here on is only called on `queue`, but `protect`

    private func startTask(for wanted: Download.Wanted) throws {
        guard let selected else { throw LibraryFiles.Conflict.ownership }
        guard let (name, resumeData) = try store.start(wanted) else { return }
        let task: URLSessionDownloadTask
        if let resumeData {
            task = session.downloadTask(withResumeData: resumeData)
        } else {
            var request = URLRequest(url: wanted.address)
            // Compressed, its length as sent would not be the file's.
            request.setValue("identity", forHTTPHeaderField: "Accept-Encoding")
            task = session.downloadTask(with: request)
        }
        task.taskDescription = LibraryTask(key: selected, task: name).description
        task.resume()
        store.hasStarted(name)
        record("download started", about: name.episode, ["resuming": .flag(resumeData != nil)])
        changed()
        fetchMissingArtwork()
    }

    /// Checks the records against the files, once, as soon as the records can be read. Before that, nothing is started
    /// or removed.
    private func check() {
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
    private func matchTasks(then: @escaping () -> Void) {
        let issued = generation
        session.getAllTasks { tasks in
            self.queue.async {
                guard issued != nil, issued == self.generation else { return then() }
                self.check()
                // With no records to go by, nothing is known to be unwanted.
                if (try? self.store.downloads()) != nil {
                    self.match(tasks)
                    for episode in self.store.newlyLost() { self.record("download lost", about: episode) }
                    self.fetchMissingArtwork()
                }
                then()
            }
        }
    }

    private func match(_ tasks: [URLSessionTask]) {
        var names: Set<DownloadTask> = []
        for task in tasks {
            guard let routed = LibraryTask(task.taskDescription), routed.key == selected else { continue }
            let name = routed.task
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
        let issued = generation
        queue.asyncAfter(deadline: .now() + ReportWait.time) {
            self.session.getAllTasks { tasks in
                self.queue.async {
                    guard issued != nil, issued == self.generation else { return }
                    let names = Set(tasks.compactMap { LibraryTask($0.taskDescription) }
                        .filter { $0.key == self.selected }.map(\.task))
                    let (cutOff, waitAgain) = self.reports.timeIsUp(missing: self.store.missing(from: names))
                    for name in cutOff { self.tell(of: self.store.cutOff(name), for: name, ["why": "no-task"]) }
                    if waitAgain { self.waitForReports() }
                    // It may have settled now, which JavaScript waits for.
                    self.changed()
                }
            }
        }
    }

    /// Writes what a report from iOS came to in the playback log, and tells JavaScript of it.
    private func tell(of outcome: DownloadStore.Outcome, for name: DownloadTask, _ details: LogDetails) {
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
        guard selected != nil else { return }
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
        guard generation != nil, !isInBackground, let onChange, let state = try? state() else { return }
        DispatchQueue.main.async {
            if !self.isAway { onChange(state) }
        }
    }

    /// As JavaScript is given it (`NativeDownloadsState`).
    private func state() throws -> [String: Any] {
        guard let generation else { throw LibraryFiles.Conflict.ownership }
        let downloads = try store.downloads().map { download in
            var state: [String: Any] = [
                "episode": try JSONSerialization.jsonObject(with: download.wanted.details),
                "status": store.isLost(download) ? "lost" : download.state.rawValue,
                "bytes": Int(clamping: download.bytes)
            ]
            if download.state == .interrupted, download.startsAgain == true { state["startAgain"] = true }
            if let total = download.total { state["total"] = Int(clamping: total) }
            if let reason = download.reason { state["reason"] = reason.rawValue }
            if let copy = store.copy(of: download.wanted.episode) { state["url"] = copy.absoluteString }
            return state
        }
        return ["generation": generation, "version": version, "settled": reports.isSettled, "downloads": downloads]
    }

    /// Keeps each download's picture beside it, for the lock screen to show with no network. One that can't be fetched
    /// is tried again as the app is next opened, and takes nothing away from its download.
    private func fetchMissingArtwork() {
        guard let selected else { return }
        let destination = store
        for (episode, address) in store.missingArtwork() where fetching.insert(selected + ":" + episode).inserted {
            Task {
                let picture = await ArtworkFile.fetch(address).flatMap(ArtworkFile.jpeg)
                queue.async {
                    self.fetching.remove(selected + ":" + episode)
                    if let picture { destination.keepArtwork(picture, for: episode) }
                }
            }
        }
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
        guard let route = LibraryTask(downloadTask.taskDescription), route.key == selected else { return }
        let name = route.task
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
        guard let route = LibraryTask(downloadTask.taskDescription), route.key == selected else { return }
        let name = route.task
        store.received(fileOffset, of: expectedTotalBytes > 0 ? expectedTotalBytes : nil, for: name)
        record("download resumed", about: name.episode, ["from": .whole(Int(clamping: fileOffset))])
        changed()
    }

    /// iOS deletes the file as this returns, so it is moved before then.
    func urlSession(
        _ session: URLSession, downloadTask: URLSessionDownloadTask, didFinishDownloadingTo location: URL
    ) {
        guard let route = LibraryTask(downloadTask.taskDescription),
              let response = downloadTask.response as? HTTPURLResponse else { return }
        let name = route.task
        let outcome = storage(route.key).finished(name, file: location, answer: DownloadAnswer(response))
        guard route.key == selected else { return }
        tell(of: outcome, for: name, ["status": .whole(response.statusCode)])
        // Another try at it may have been started meanwhile. This cancels that.
        if case .stored = outcome { matchTasks {} }
    }

    /// With no error, the file has been dealt with above, whatever the host answered with.
    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        guard let route = LibraryTask(task.taskDescription) else { return }
        let name = route.task
        let destination = storage(route.key)
        _ = try? destination.downloads()
        guard let error else {
            let outcome = destination.ended(name)
            if route.key == selected { tell(of: outcome, for: name, ["why": "no-file"]) }
            return
        }
        let failure = Failure(error)
        let urlError = error as? URLError
        let outcome = destination.stopped(
            name, failure, isCancelled: urlError?.code == .cancelled, bytes: task.countOfBytesReceived,
            resumeData: (error as NSError).userInfo[NSURLSessionDownloadTaskResumeData] as? Data
        )
        guard route.key == selected else { return }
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
