import Foundation

/// A download carries just enough of the native catalog to survive eviction of Caches.
struct BookRecording: Codable {
    let book: CatalogBook
    let item: String
    let track: BookCatalog.Track

    func matches(_ other: BookRecording) -> Bool {
        book.id == other.book.id && item == other.item && track.file == other.track.file &&
            track.length == other.track.length && book.format == other.book.format
    }
}

extension BookCatalog {
    func recording(_ id: String) -> BookRecording? {
        guard let book = books.first(where: { $0.id == id }), book.supported,
              let item = items[id], let track = tracks?[id] else { return nil }
        return BookRecording(book: book, item: item, track: track)
    }
}

struct BookDownloadState: Encodable {
    let book: CatalogBook
    let current: Bool
    let status: String
    let bytes: Int64
    let total: Int64
    let reason: String?
    let attempt: String?
}

/// Only a full snapshot can grant a playable file. The random task attempt
/// prevents bytes from a removed transfer from advancing its replacement.
struct BookTransferProgress: Encodable, Equatable, Sendable {
    let attempt: String
    let bytes: Int64
}

/// The same iOS session and file store as podcasts, in a separate directory per
/// authenticated connection. Only opaque identifiers go in task descriptions.
/// Calls from the shelf actor and the background session serialize here. Never
/// wait for either caller (or main) from this queue.
final class BookDownloads: @unchecked Sendable {
    private let queue = DispatchQueue(label: "com.brandontramos.tincan.book-files")
    private let root: URL
    private let protect: (URL) -> Void
    private let session: () -> URLSession
    private let submit: (URLSession, URLRequest, String, Data?) -> Void
    // Opaque resume data can contain an Authorization header. Never write
    // it to the app's files or reuse it after a change of URL or token.
    private struct Resume {
        let request: URLRequest
        let data: Data
        let bytes: Int64
    }
    private var resumable: [UUID: [String: Resume]] = [:]
    private let changed: (_ progressOnly: Bool) -> Void
    // The native record includes the whole chapter list. Decode it once per edition.
    private var decoded: [UUID: [String: (details: Data, info: BookRecording)]] = [:]
    private var stores: [UUID: DownloadStore] = [:]
    private var reporting = false
    private var inBackground = false
    private let decoder = JSONDecoder()
    private let encoder = JSONEncoder()
    private var openRead: (key: UUID, id: String, url: URL, handle: FileHandle)?

    private func closeOpenRead(ifMatches key: UUID? = nil, id: String? = nil) {
        guard let active = openRead else { return }
        if let key, active.key != key { return }
        if let id, active.id != id { return }
        try? active.handle.close()
        openRead = nil
    }

    init(root: URL, protect: @escaping (URL) -> Void = { _ in },
         session: @escaping () -> URLSession, changed: @escaping (Bool) -> Void = { _ in },
         submit: @escaping (URLSession, URLRequest, String, Data?) -> Void = { session, request, description, data in
             let task = data.map { session.downloadTask(withResumeData: $0) } ?? session.downloadTask(with: request)
             task.taskDescription = description
             task.resume()
         }) {
        self.submit = submit
        self.root = root
        self.protect = protect
        self.session = session
        self.changed = changed
    }

    static func transfer(_ description: String?) -> DownloadTransfer? {
        guard let description, description.hasPrefix("book:") else { return nil }
        return DownloadTransfer(String(description.dropFirst(5)))
    }

    private func store(_ key: UUID, create: Bool = false) throws -> DownloadStore? {
        if let store = stores[key] { return store }
        let folder = root.appending(path: key.uuidString)
        guard create || FileManager.default.fileExists(atPath: folder.path) else { return nil }
        let store = DownloadStore(in: folder, protect: protect)
        _ = try store.check()
        stores[key] = store
        reconcile(key, store)
        return store
    }

    /// On relaunch a transfer might be missing because iOS is delivering its
    /// final report. Give it the same grace period as an episode.
    private func reconcile(_ key: UUID, _ store: DownloadStore, waiting: Set<DownloadTask> = []) {
        let pending = Set(store.missing(from: []))
        guard !pending.isEmpty else { return }
        session().getAllTasks { tasks in
            self.queue.async {
                guard self.stores[key] === store else { return }
                var missing = pending
                for task in tasks {
                    guard let transfer = Self.transfer(task.taskDescription), transfer.library == key,
                          missing.remove(transfer.task) != nil else { continue }
                    store.received(task.countOfBytesReceived, atLeast: true, of: nil, for: transfer.task)
                    if task.state == .suspended { task.resume() }
                }
                for task in missing.intersection(waiting) { _ = store.cutOff(task) }
                self.changed(false)
                let next = missing.subtracting(waiting)
                if !next.isEmpty {
                    self.queue.asyncAfter(deadline: .now() + ReportWait.time) {
                        if self.stores[key] === store { self.reconcile(key, store, waiting: next) }
                    }
                }
            }
        }
    }

    private func recording(_ download: Download, in key: UUID) throws -> BookRecording {
        let wanted = download.wanted
        if let cached = decoded[key]?[wanted.episode], cached.details == wanted.details { return cached.info }
        let info = try decoder.decode(BookRecording.self, from: wanted.details)
        decoded[key, default: [:]][wanted.episode] = (wanted.details, info)
        return info
    }

    func failed(_ transfer: DownloadTransfer) -> Bool {
        queue.sync {
            guard let store = try? store(transfer.library) else { return false }
            return (try? store.downloads().contains { $0.task == transfer.task && $0.state == .failed }) == true
        }
    }

    func recordings(_ key: UUID) throws -> [BookRecording] {
        try queue.sync { try store(key)?.downloads().map { try recording($0, in: key) } ?? [] }
    }

    func states(_ key: UUID, catalog: BookCatalog) throws -> [BookDownloadState] {
        try queue.sync {
            guard let store = try store(key) else { return [] }
            let files = try store.downloads()
            guard !files.isEmpty else { return [] }
            let booksById = Dictionary(catalog.books.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
            return try files.map { download in
                let info = try recording(download, in: key)
                let current: Bool
                if let book = booksById[info.book.id], book.supported,
                   let item = catalog.items[info.book.id], let track = catalog.tracks?[info.book.id] {
                    current = info.matches(BookRecording(book: book, item: item, track: track))
                } else {
                    current = false
                }
                return BookDownloadState(book: info.book, current: current,
                                         status: store.isLost(download) ? "lost" : download.state.rawValue,
                                         bytes: resumable[key]?[info.book.id]?.bytes ?? download.bytes,
                                         total: info.track.length, reason: download.reason?.rawValue,
                                         attempt: download.state == .downloading ? download.attempt : nil)
            }
        }
    }

    func progress(_ key: UUID) throws -> [BookTransferProgress] {
        try queue.sync {
            guard let store = try store(key) else { return [] }
            return try store.downloads().compactMap { file in
                guard file.state == .downloading, file.isRemoved != true else { return nil }
                return BookTransferProgress(attempt: file.attempt, bytes: file.bytes)
            }
        }
    }

    func moved(inBackground: Bool) {
        queue.async { self.inBackground = inBackground }
    }

    func start(_ key: UUID, _ info: BookRecording, request: URLRequest) throws {
        try queue.sync {
            guard let store = try store(key, create: true), let url = request.url else { throw BookProblem.storage }
            let wanted = Download.Wanted(episode: info.book.id, details: try encoder.encode(info),
                                         address: url, artwork: nil)
            guard let (name, _) = try store.start(wanted) else { return }
            var data: Data?
            if let resume = resumable[key]?.removeValue(forKey: info.book.id),
               resume.request.url == url, let header = request.value(forHTTPHeaderField: "Authorization"),
               resume.request.value(forHTTPHeaderField: "Authorization") == header {
                data = resume.data
                store.received(resume.bytes, of: nil, for: name)
            }
            submit(session(), request, "book:" + DownloadTransfer(key, name).description, data)
            store.hasStarted(name)
            changed(false)
        }
    }

    func remove(_ key: UUID, id: String) throws {
        try queue.sync {
            closeOpenRead(ifMatches: key, id: id)
            guard let store = try store(key),
                  let download = try store.downloads().first(where: { $0.wanted.episode == id }) else { return }
            _ = try store.remove(id)
            resumable[key]?[id] = nil
            decoded[key]?[id] = nil
            cancel(key, task: download.task)
            changed(false)
        }
    }

    func clear(_ key: UUID) throws {
        try queue.sync {
            closeOpenRead(ifMatches: key)
            let folder = root.appending(path: key.uuidString)
            stores[key] = nil
            resumable[key] = nil
            decoded[key] = nil
            cancel(key)
            do { try FileManager.default.removeItem(at: folder) }
            catch CocoaError.fileNoSuchFile {}
        }
    }

    private func cancel(_ key: UUID, task: DownloadTask? = nil) {
        session().getAllTasks { tasks in
            for running in tasks {
                guard let transfer = Self.transfer(running.taskDescription), transfer.library == key,
                      task == nil || task == transfer.task else { continue }
                running.cancel()
            }
        }
    }

    func received(_ transfer: DownloadTransfer, bytes: Int64) {
        queue.sync {
            guard let store = try? store(transfer.library),
                  store.received(bytes, of: nil, for: transfer.task) else { return }
            guard !inBackground, !reporting else { return }
            reporting = true
            queue.asyncAfter(deadline: .now() + 0.25) {
                self.reporting = false
                if !self.inBackground { self.changed(true) }
            }
        }
    }

    /// A late report after deletion must never substitute an earlier edition.
    func finished(_ transfer: DownloadTransfer, file: URL, response: HTTPURLResponse) {
        queue.sync {
            closeOpenRead(ifMatches: transfer.library, id: transfer.task.episode)
            let task = transfer.task
            guard let store = try? store(transfer.library), store.isWanted(task),
                  let download = try? store.downloads().first(where: { $0.task == task }),
                  let info = try? recording(download, in: transfer.library) else { return }
            let length = try? file.resourceValues(forKeys: [.fileSizeKey]).fileSize
            let valid = response.url == download.wanted.address && length == Int(info.track.length) &&
                (response.value(forHTTPHeaderField: "Content-Encoding") ?? "identity").lowercased() == "identity"
            let answer = valid ? DownloadAnswer(response) : DownloadAnswer(status: 400, type: nil, address: nil, total: nil)
            _ = store.finished(task, file: file, answer: answer)
            changed(false)
        }
    }

    func ended(_ transfer: DownloadTransfer, error: Error?, request: URLRequest? = nil) {
        queue.sync {
            guard let store = try? store(transfer.library), store.isWanted(transfer.task) else { return }
            if let error {
                let bytes = store.bytes(of: transfer.task)
                let resume = (error as NSError).userInfo[NSURLSessionDownloadTaskResumeData] as? Data
                let cancelled = (error as? URLError)?.code == .cancelled
                let result = store.stopped(transfer.task, Failure(error), isCancelled: cancelled || resume != nil,
                                           bytes: 0, resumeData: nil)
                if case .interrupted = result, let request, let resume {
                    resumable[transfer.library, default: [:]][transfer.task.episode] =
                        Resume(request: request, data: resume, bytes: bytes)
                }
            } else {
                _ = store.ended(transfer.task)
            }
            changed(false)
        }
    }

    /// Called for each bounded player read so a playing stream can switch to
    /// the finished copy without reloading or moving the listener's place.
    func read(_ key: UUID, id: String, address: URL, length: Int64, range: Range<Int64>) -> Data? {
        queue.sync {
            guard let store = try? store(key),
                  let saved = store.find(id),
                  saved.wanted.address == address, saved.bytes == length,
                  let url = store.verifiedFile(of: saved) else {
                closeOpenRead(ifMatches: key, id: id)
                return nil
            }
            let file: FileHandle
            if let active = openRead, active.key == key, active.id == id, active.url == url {
                file = active.handle
            } else {
                closeOpenRead()
                guard let opened = try? FileHandle(forReadingFrom: url) else { return nil }
                openRead = (key, id, url, opened)
                file = opened
            }
            guard (try? file.seek(toOffset: UInt64(range.lowerBound))) != nil,
                  let bytes = try? file.read(upToCount: range.count), bytes.count == range.count else {
                closeOpenRead()
                return nil
            }
            return bytes
        }
    }
}
