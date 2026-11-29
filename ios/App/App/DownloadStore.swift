import Foundation

/// One episode's download, as it is kept on the phone.
struct Download: Codable, Equatable {
    enum State: String, Codable {
        /// iOS is fetching it, or waiting for the network.
        case downloading
        /// iOS has given up on it, and it can be started again.
        case interrupted
        case downloaded
        case failed
    }

    /// `DownloadFailure` in `src/services.ts` has what each means.
    enum Reason: String, Codable {
        case unavailable
        case noSpace
        case other
    }

    /// What is asked for, as JavaScript gave it.
    struct Wanted: Codable, Equatable {
        /// TinCan's ID for the episode.
        let episode: String
        /// All that JavaScript knows of the episode, as JSON, for its screens to show with no network.
        let details: Data
        let address: URL
        let artwork: URL?
    }

    var wanted: Wanted
    /// What its files are called, but for their endings. Nothing that came from a feed or a host is in a file's name.
    let name: String
    /// Which try at it this is. iOS can report one late, when there has been another since.
    var attempt: String
    var state: State
    /// How much has arrived or, once it is interrupted, how much of that can be gone on from.
    var bytes: Int64 = 0
    /// How long the whole file is, if the host says.
    var total: Int64?
    /// The stored file's name. Never its whole path: the app's folder moves when the app is updated.
    var file: String?
    var reason: Reason?

    var task: DownloadTask { DownloadTask(attempt: attempt, episode: wanted.episode) }
}

/// Which try at which download one of iOS's tasks is. iOS keeps this with the task, and it holds no address.
struct DownloadTask: Hashable {
    let attempt: String
    let episode: String

    init(attempt: String, episode: String) {
        self.attempt = attempt
        self.episode = episode
    }

    /// From a task's description. Nil if it isn't one of these.
    init?(_ description: String?) {
        guard let parts = description?.split(separator: " ", maxSplits: 1), parts.count == 2 else { return nil }
        self.init(attempt: String(parts[0]), episode: String(parts[1]))
    }

    var description: String { "\(attempt) \(episode)" }
}

/// Keeps the downloads, and their files, in a folder of their own: the records
/// in `downloads.json`, and for each download its audio, its artwork and what
/// iOS gives to go on from an interrupted one. It also decides what becomes of
/// a download when iOS reports on it. `Downloader` does the rest.
///
/// **Records that can't be read are not an empty list.** The file is then left
/// alone, and everything that needs it throws.
///
/// What is asked for is in the file before it is done. What iOS reports can't
/// be refused, so if that can't be written, it is tried again with the next
/// change.
///
/// Use it from one queue, as `Downloader` does.
final class DownloadStore {
    /// What a report from iOS came to.
    enum Outcome: Equatable {
        case stored(bytes: Int64)
        case interrupted
        case failed(Download.Reason)
        /// The download has been removed, or the report is about an earlier try.
        case none
    }

    private let folder: URL
    private let protect: (URL) -> Void
    /// Oldest first. Nil until they have been read.
    private var kept: [Download]?

    private var records: URL { folder.appending(path: "downloads.json") }

    /// `protect` gives the folder and each file whatever protection they need, whenever one is made, moved or replaced.
    init(in folder: URL, protect: @escaping (URL) -> Void = { _ in }) {
        self.folder = folder
        self.protect = protect
    }

    func downloads() throws -> [Download] {
        if let kept { return kept }
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        protect(folder)
        guard FileManager.default.fileExists(atPath: records.path) else {
            kept = []
            return []
        }
        // Either throws if the records can't be used.
        let found = try JSONDecoder().decode([Download].self, from: Data(contentsOf: records))
        kept = found
        return found
    }

    // MARK: - What is asked for

    /// The episode is to be downloaded. Returns the task to start, with what to go on from if there is any, or nil if
    /// it is downloading or downloaded already. Say when it has been started (`hasStarted`).
    func start(_ wanted: Download.Wanted) throws -> (task: DownloadTask, resumeData: Data?)? {
        var all = try downloads()
        let index = all.firstIndex { $0.wanted.episode == wanted.episode }
        let before = index.map { all[$0] }
        if let before, before.state == .downloading || storedFile(of: before) != nil { return nil }
        var download = Download(
            wanted: wanted, name: before?.name ?? UUID().uuidString, attempt: UUID().uuidString, state: .downloading
        )
        let resumeData = try? Data(contentsOf: resumeFile(of: download))
        if resumeData != nil {
            download.bytes = before?.bytes ?? 0
            download.total = before?.total
        }
        if let index { all[index] = download } else { all.append(download) }
        try write(all)
        kept = all
        return (download.task, resumeData)
    }

    /// The task has been started. iOS now has what it was to go on from, and that can't be used twice.
    func hasStarted(_ task: DownloadTask) {
        guard let download = find(task.episode) else { return }
        try? delete(resumeFile(of: download))
    }

    /// Deletes all that is stored of the episode, and forgets its download. If a file can't be deleted, it is kept.
    func remove(_ episode: String) throws {
        var all = try downloads()
        guard let download = find(episode) else { return }
        for file in [storedFile(of: download), resumeFile(of: download), artworkFile(of: download)] {
            if let file { try delete(file) }
        }
        all.removeAll { $0.wanted.episode == episode }
        try write(all)
        kept = all
    }

    // MARK: - What iOS reports

    /// Whether the task's download still waits for it.
    func isWanted(_ task: DownloadTask) -> Bool {
        find(task.episode).map { $0.task == task && $0.state == .downloading } ?? false
    }

    /// This much has arrived, of this many bytes if the host says. It is kept in memory alone, as it comes so often.
    /// With `atLeast`, more than this may have: iOS's own count for a task may leave out what came before it.
    func received(_ bytes: Int64, atLeast: Bool = false, of total: Int64?, for task: DownloadTask) {
        guard isWanted(task), let index = kept?.firstIndex(where: { $0.wanted.episode == task.episode }),
              let known = kept?[index].bytes else { return }
        kept?[index].bytes = atLeast ? max(bytes, known) : bytes
        if let total, !atLeast || total >= known { kept?[index].total = total }
    }

    /// How much of its file has arrived, or is kept to go on from.
    func bytes(of task: DownloadTask) -> Int64 { find(task.episode)?.bytes ?? 0 }

    /// iOS has fetched this file, which it deletes once its report has been dealt with. A whole file is taken even from
    /// an earlier try: its report can come once another try has started.
    func finished(_ task: DownloadTask, file: URL, answer: DownloadAnswer) -> Outcome {
        guard (try? downloads()) != nil else { return .failed(.other) }
        guard let download = find(task.episode), storedFile(of: download) == nil else { return .none }
        do {
            let size = Int64(try file.resourceValues(forKeys: [.fileSizeKey]).fileSize ?? 0)
            let verdict = answer.verdict(size: size)
            if case .whole(let ending) = verdict {
                let stored = folder.appending(path: "\(download.name).\(ending)")
                // One that an earlier launch moved there, but couldn't record.
                try delete(stored)
                try FileManager.default.moveItem(at: file, to: stored)
                protect(stored)
                change(task.episode) {
                    $0.state = .downloaded
                    $0.bytes = size
                    $0.total = size
                    $0.file = stored.lastPathComponent
                    $0.reason = nil
                }
                try? delete(resumeFile(of: download))
                return .stored(bytes: size)
            }
            guard isWanted(task) else { return .none }
            switch verdict {
            case .startAgain: return interrupt(task, at: 0, resumeData: nil)
            case .notTheFile: return fail(task, .unavailable)
            case .tooLong, .whole: return fail(task, .other)
            }
        } catch {
            guard isWanted(task) else { return .none }
            return fail(task, Failure(error).isOutOfSpace ? .noSpace : .other)
        }
    }

    /// iOS has given up on the task, or cancelled it, having fetched this much. `resumeData` is what it gave to go on
    /// from, if anything.
    func stopped(
        _ task: DownloadTask, _ failure: Failure, isCancelled: Bool, bytes: Int64, resumeData: Data?
    ) -> Outcome {
        // It may already be known to have been cut off (`cutOff`), but not yet what there is to go on from.
        guard let download = find(task.episode), download.task == task,
              download.state == .downloading || download.state == .interrupted else { return .none }
        if failure.isOutOfSpace { return fail(task, .noSpace) }
        guard resumeData != nil || isCancelled || failure.isNetwork else { return fail(task, .other) }
        return interrupt(task, at: max(bytes, download.bytes), resumeData: resumeData)
    }

    /// The task has ended with no error. Returns `none` if its file has been dealt with, as it should have been.
    func ended(_ task: DownloadTask) -> Outcome {
        isWanted(task) ? fail(task, .other) : .none
    }

    /// The downloads that should have a task, but don't: either iOS has still to report on them, or it never will.
    func missing(from tasks: Set<DownloadTask>) -> [DownloadTask] {
        (kept ?? []).filter { $0.state == .downloading }.map(\.task).filter { !tasks.contains($0) }
    }

    /// The task has gone, with no word from iOS, as after the app was closed from the app switcher.
    func cutOff(_ task: DownloadTask) -> Outcome {
        guard isWanted(task), let download = find(task.episode) else { return .none }
        // Only if the app ended as it was being started.
        return interrupt(task, at: download.bytes, resumeData: try? Data(contentsOf: resumeFile(of: download)))
    }

    // MARK: - What is stored

    /// The episode's stored copy, if it has one that is still there.
    func copy(of episode: String) -> URL? {
        _ = try? downloads()
        return find(episode).flatMap(storedFile)
    }

    /// The picture at this address, if it was kept with a download.
    func artwork(at address: URL) -> URL? {
        guard let all = try? downloads() else { return nil }
        return all.filter { $0.wanted.artwork == address }.map(artworkFile).first(where: exists)
    }

    /// The pictures still to be kept, by episode.
    func missingArtwork() -> [(episode: String, address: URL)] {
        ((try? downloads()) ?? []).compactMap { download in
            guard let address = download.wanted.artwork, !exists(artworkFile(of: download)) else { return nil }
            return (download.wanted.episode, address)
        }
    }

    func keepArtwork(_ picture: Data, for episode: String) {
        guard let download = find(episode) else { return }
        let file = artworkFile(of: download)
        guard (try? picture.write(to: file, options: .atomic)) != nil else { return }
        protect(file)
    }

    // MARK: - Helpers

    private func find(_ episode: String) -> Download? {
        kept?.first { $0.wanted.episode == episode }
    }

    /// It can be gone on from where it was only with what iOS gave for that.
    private func interrupt(_ task: DownloadTask, at bytes: Int64, resumeData: Data?) -> Outcome {
        guard let download = find(task.episode) else { return .none }
        let file = resumeFile(of: download)
        var isKept = false
        if let resumeData {
            isKept = (try? resumeData.write(to: file, options: .atomic)) != nil
            if isKept { protect(file) }
        }
        if !isKept { try? delete(file) }
        change(task.episode) {
            $0.state = .interrupted
            $0.bytes = isKept ? bytes : 0
        }
        return .interrupted
    }

    private func fail(_ task: DownloadTask, _ reason: Download.Reason) -> Outcome {
        if let download = find(task.episode) { try? delete(resumeFile(of: download)) }
        change(task.episode) {
            $0.state = .failed
            $0.reason = reason
            $0.bytes = 0
        }
        return .failed(reason)
    }

    /// Changes a download, whether or not that can be written now.
    private func change(_ episode: String, _ change: (inout Download) -> Void) {
        guard var all = kept, let index = all.firstIndex(where: { $0.wanted.episode == episode }) else { return }
        change(&all[index])
        kept = all
        try? write(all)
    }

    private func write(_ all: [Download]) throws {
        try JSONEncoder().encode(all).write(to: records, options: .atomic)
        protect(records)
    }

    private func storedFile(of download: Download) -> URL? {
        guard download.state == .downloaded, let name = download.file else { return nil }
        let file = folder.appending(path: name)
        return exists(file) ? file : nil
    }

    private func resumeFile(of download: Download) -> URL { folder.appending(path: "\(download.name).resume") }

    private func artworkFile(of download: Download) -> URL { folder.appending(path: "\(download.name).artwork") }

    private func exists(_ file: URL) -> Bool { FileManager.default.fileExists(atPath: file.path) }

    /// Deletes the file, if it is there.
    private func delete(_ file: URL) throws {
        if exists(file) { try FileManager.default.removeItem(at: file) }
    }
}
