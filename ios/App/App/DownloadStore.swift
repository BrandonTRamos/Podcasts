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

        /// In the playback log.
        var word: StaticString {
            switch self {
            case .downloading: return "downloading"
            case .interrupted: return "interrupted"
            case .downloaded: return "downloaded"
            case .failed: return "failed"
            }
        }
    }

    /// `DownloadFailure` in `src/services.ts` has what each means.
    enum Reason: String, Codable {
        case unavailable
        case noSpace
        case other

        /// In the playback log.
        var word: StaticString {
            switch self {
            case .unavailable: return "unavailable"
            case .noSpace: return "noSpace"
            case .other: return "other"
            }
        }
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

    // Records from before ticket 14 don't have these. Any new one has to be optional too.

    /// This try goes on from what iOS gave for that.
    var isResumed: Bool?
    /// It is interrupted as what iOS gave proved to be no use, so it starts again.
    var startsAgain: Bool?
    /// Its file is known to have gone, and that has been told of.
    var isKnownLost: Bool?
    /// The listener has removed it. This is kept while its files are deleted, in case the app ends meanwhile.
    var isRemoved: Bool?
    /// A transfer pin until the complete file is verified. Only a stored copy exposes it to playback.
    var prepared: PreparedManifest?
    var verified: PreparedFile?
    var didRenewGrant: Bool?

    var task: DownloadTask { DownloadTask(attempt: attempt, episode: wanted.episode, prepared: prepared != nil) }
}

/// Keeps the downloads, and their files, in a folder of their own: the records
/// (`DownloadRecords`), and for each download its audio, its artwork and what
/// iOS gives to go on from an interrupted one. Each file's name starts with
/// its download's. It also decides what becomes of a download when iOS reports
/// on it. `Downloader` does the rest.
///
/// **Records that can't be read are not an empty list.** Everything that needs
/// them then throws, and nothing is changed.
///
/// **Files are deleted in three cases alone**, and only ones named as above:
/// - the listener removes the download (`remove`)
/// - they are replaced, or of no more use, as their download goes on
/// - at launch, they have no record, and none can be missing (`check`)
///
/// A start is in the records before it is done. What iOS reports can't be
/// refused, so if that can't be written, it is tried again with the next
/// change.
///
/// Use it from one queue, as `Downloader` does.
final class DownloadStore {
    /// What a report from iOS came to.
    enum Outcome: Equatable {
        case stored(bytes: Int64)
        case interrupted
        case failed(Download.Reason)
        /// The records can't be read yet. Its whole file is kept for `check` to look at once they can.
        case waiting
        /// The download has been removed, or the report is about an earlier try.
        case none
    }

    /// What was freed by removing a download.
    struct Removal: Equatable {
        let was: Download.State
        /// Of all its files here. iOS deletes its own part of one that is still arriving.
        let bytes: Int64
    }

    /// What the check at launch found, and has dealt with.
    enum Finding: Equatable {
        /// Records were damaged or missing, and this many downloads were recovered from their own copies.
        case recovered(Int)
        /// The app had ended while this was being removed.
        case removed(episode: String, Removal)
        /// Its whole file had been stored, but the app ended before that could be recorded.
        case stored(episode: String, bytes: Int64)
        /// These had no record, and have been deleted.
        case deleted(files: Int, bytes: Int64)
        /// These have no record, but one may be missing, so they were left alone.
        case leftAlone(files: Int, bytes: Int64)
    }

    /// A file in the folder that belongs to a download, or did.
    private struct StoredFile {
        let url: URL
        /// The download's name.
        let download: String
        let size: Int64

        /// Audio is stored under its last name only once it is whole, whatever the type of it is.
        var isAudio: Bool {
            !["resume", "artwork"].contains(url.pathExtension) && !DownloadRecords.isRecord(url.lastPathComponent)
        }
    }

    private let folder: URL
    private let protect: (URL) -> Void
    private let records: DownloadRecords
    /// Oldest first. Nil until they have been read.
    private var kept: [Download]?
    /// Recheck the ID at the cached index. Removal can shift the remaining rows.
    private var indices: [String: Int] = [:]
    private var resumes: [String: PreparedResume] = [:]
    private var hasToldOfRecovery = false

    /// `protect` gives the folder and each file whatever protection they need, whenever one is made, moved or replaced.
    init(in folder: URL, protect: @escaping (URL) -> Void = { _ in }) {
        self.folder = folder
        self.protect = protect
        records = DownloadRecords(in: folder, protect: protect)
    }

    func downloads() throws -> [Download] {
        if let kept { return kept }
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        protect(folder)
        let found = try records.read()
        kept = found
        return found
    }

    /// A restart may find both copies. Publish the merged index before retiring
    /// any old files. Hard links keep a large audio library within the free space.
    fileprivate func importDownloads(from legacy: DownloadStore) throws {
        _ = try legacy.check()
        var all = try downloads()
        let episodes = Set(all.map { $0.wanted.episode })
        let missing = try legacy.downloads().filter { !episodes.contains($0.wanted.episode) && $0.isRemoved != true }
        let names = Set(missing.map(\.name))
        for file in try legacy.storedFiles() where names.contains(file.download) {
            let destination = folder.appending(path: file.url.lastPathComponent)
            if !exists(destination) {
                try FileManager.default.linkItem(at: file.url, to: destination)
                protect(destination)
            }
        }
        all += missing
        try records.write(all)
        kept = all
    }

    fileprivate func retireImportedDownloads() throws {
        for download in try downloads() {
            _ = try discard(download)
        }
        try records.write([])
    }

    // MARK: - The check at launch

    /// Checks the records against the files. **Do this as the app launches, before anything else**: a file that isn't
    /// in use now could be later. iOS's reports wait meanwhile, as they come on the same queue. Its tasks don't matter
    /// here: a file that is still arriving isn't in this folder, and the one it is moved to has its download's name.
    ///
    /// If it throws, it stopped part way, and can be done again.
    func check() throws -> [Finding] {
        var findings: [Finding] = []
        var all = try downloads()
        let isWaiting = { (download: Download) in
            download.isRemoved != true && (download.state == .downloading || download.state == .interrupted)
        }

        // What finished while the records couldn't be read is named after its try (`keep`).
        let waiting = Dictionary(all.lazy.filter(isWaiting).map { ($0.attempt, $0) }, uniquingKeysWith: { first, _ in first })
        for file in try storedFiles() where file.isAudio {
            guard let download = waiting[file.download] else { continue }
            guard download.prepared?.valid != false else { continue }
            let suffix = download.prepared?.format.lowercased() ?? file.url.pathExtension
            let stored = folder.appending(path: "\(download.name).\(suffix)")
            try delete(stored)
            try FileManager.default.moveItem(at: file.url, to: stored)
        }
        let files = try storedFiles()

        // Audio with a copy of its record beside it isn't left over: removing it would have deleted both. Not if it
        // could be what a record that can't be made out is of.
        let recorded = Set(all.map(\.name))
        var found: [Download] = []
        var spared: Set<String> = []
        for name in Set(files.filter { $0.isAudio && !recorded.contains($0.download) }.map(\.download)).sorted() {
            guard !records.hasUnknown, let copy = try records.copy(of: name), copy.isRemoved != true else { continue }
            if let other = (all + found).first(where: { $0.wanted.episode == copy.wanted.episode }) {
                // The episode is being downloaded under another name. Until that is stored, this may be all there is.
                if storedFile(of: other) == nil { spared.insert(name) }
            } else {
                found.append(copy)
            }
        }
        if !found.isEmpty {
            all += found
            try records.write(all)
            kept = all
        }
        let recovered = hasToldOfRecovery ? nil : records.recovered
        hasToldOfRecovery = true
        if recovered != nil || !found.isEmpty { findings.append(.recovered((recovered ?? 0) + found.count)) }

        // Every name that has had a record. What is deleted from here on is either under one of these, or left over.
        let names = Set(all.map(\.name))
        for download in all where download.isRemoved == true {
            guard let removal = try? discard(download) else { continue }
            findings.append(.removed(episode: download.wanted.episode, removal))
        }
        let audio = files.lazy.filter { $0.isAudio && $0.size > 0 }
        let audioFiles = Dictionary(audio.map { ($0.download, $0) }, uniquingKeysWith: { first, _ in first })
        for download in kept ?? [] where isWaiting(download) {
            guard let audio = audioFiles[download.name] else { continue }
            if let pin = download.prepared,
               audio.url.pathExtension != pin.format.lowercased() || !pin.verifies(audio.url, size: audio.size) {
                try delete(audio.url)
                _ = fail(download.task, .unavailable)
                continue
            }
            protect(audio.url)
            hasStored(audio.url, size: audio.size, for: download)
            findings.append(.stored(episode: download.wanted.episode, bytes: audio.size))
        }

        let mayBeMissing = try records.mayBeMissing()
        let leftOver = files.filter { !names.contains($0.download) && !spared.contains($0.download) }
        let dealtWith = mayBeMissing ? leftOver : leftOver.filter { (try? delete($0.url)) != nil }
        if !dealtWith.isEmpty {
            let bytes = dealtWith.reduce(0) { $0 + $1.size }
            let count = dealtWith.count
            findings.append(mayBeMissing ? .leftAlone(files: count, bytes: bytes) : .deleted(files: count, bytes: bytes))
        }

        // Builds before ticket 14 made none, and one may not have been written, or could be from before a change.
        for download in kept ?? [] where (try? records.copy(of: download.name)) != download {
            records.writeCopy(of: download)
        }
        return findings
    }

    func receiptChecks() -> [ReceiptCheck] {
        (kept ?? []).compactMap { $0.receiptCheck(in: folder, protect: protect) }
    }

    func accept(_ verified: ReceiptCheck.Verified) -> Bool {
        let job = verified.check
        guard let item = find(job.episode), job.stillMatches(item, in: folder) else { return false }
        change(item) { $0.verified = job.before; $0.isKnownLost = nil }
        return true
    }

    /// The episodes whose stored files have gone, or aren't whole any more, each only once.
    func newlyLost(excluding pending: Set<String> = []) -> [String] {
        let lost = (kept ?? []).filter { !pending.contains($0.wanted.episode) && isLost($0) && $0.isKnownLost != true }
        for download in lost { change(download) { $0.isKnownLost = true } }
        return lost.map(\.wanted.episode)
    }

    /// The download's verified audio file, if it is downloaded and whole on disk.
    func verifiedFile(of download: Download) -> URL? { storedFile(of: download) }

    /// It was downloaded, but its file has gone, or isn't whole any more.
    func isLost(_ download: Download) -> Bool {
        download.state == .downloaded && storedFile(of: download) == nil
    }

    // MARK: - What is asked for

    /// The episode is to be downloaded. Returns the task to start, with what to go on from if there is any, or nil if
    /// it is downloading or downloaded already. Say when it has been started (`hasStarted`).
    func start(_ wanted: Download.Wanted, prepared: PreparedGrant? = nil) throws -> (task: DownloadTask, resumeData: Data?)? {
        var all = try downloads()
        let index = all.firstIndex { $0.wanted.episode == wanted.episode }
        let before = index.map { all[$0] }
        if let before {
            if before.state == .downloading || storedFile(of: before) != nil { return nil }
            // It is lost. What there is of it isn't whole, so it must not be taken for what is about to be fetched.
            if before.state == .downloaded { try deleteAudio(of: before) }
        }
        var download = Download(
            wanted: wanted, name: before?.name ?? UUID().uuidString, attempt: UUID().uuidString, state: .downloading
        )
        download.prepared = prepared?.manifest
        if before?.state == .interrupted { download.didRenewGrant = before?.didRenewGrant }
        let resumeData: Data?
        if let prepared {
            resumeData = resumes[download.name]?.resume(prepared)
        } else {
            resumeData = before?.prepared == nil ? try? Data(contentsOf: resumeFile(of: download)) : nil
        }
        if resumeData != nil {
            download.bytes = before?.bytes ?? 0
            download.total = before?.total
            download.isResumed = true
        }
        if let index { all[index] = download } else { all.append(download) }
        try records.write(all)
        kept = all
        records.writeCopy(of: download)
        if resumeData != nil, prepared != nil {
            resumes[download.name]?.data = nil // The resumed request still uses its original grant.
        } else {
            resumes[download.name] = prepared.map { PreparedResume(grant: $0) }
        }
        return (download.task, resumeData)
    }

    /// The task has been started. iOS now has what it was to go on from, and that can't be used twice.
    func hasStarted(_ task: DownloadTask) {
        guard let download = find(task.episode) else { return }
        try? delete(resumeFile(of: download))
    }

    /// Deletes all that is stored of the episode, and then forgets its download. Returns nil if it had none. If a file
    /// can't be deleted, the download is kept. The audio goes last, so it still has that.
    ///
    /// First it is marked as removed, so if the app ends part way, the next launch carries on. It goes ahead even if
    /// that can't be written: there may be no room, which is what removing it is for. If the app ended then, it would
    /// show as lost, or as a download that was cut off.
    func remove(_ episode: String) throws -> Removal? {
        _ = try downloads()
        return try find(episode).map { try discard($0) }
    }

    private func discard(_ download: Download) throws -> Removal {
        change(download) { $0.isRemoved = true }
        var bytes: Int64 = 0
        do {
            let files = try storedFiles().filter { $0.download == download.name }
            for file in files.filter({ !$0.isAudio }) + files.filter({ $0.isAudio }) {
                try delete(file.url)
                bytes += file.size
            }
        } catch {
            change(download) { $0.isRemoved = nil }
            throw error
        }
        resumes[download.name] = nil
        let rest = (kept ?? []).filter { $0.name != download.name }
        kept = rest
        indices[download.wanted.episode] = nil
        // If it can't be written now, the mark is still there for the next launch.
        try? records.write(rest)
        return Removal(was: download.state, bytes: bytes)
    }

    // MARK: - What iOS reports

    /// Whether the task's download still waits for it.
    func isWanted(_ task: DownloadTask) -> Bool {
        find(task.episode).map { $0.task == task && $0.state == .downloading } ?? false
    }

    /// This much has arrived, of this many bytes if the host says. It is kept in memory alone, as it comes so often.
    /// With `atLeast`, more than this may have: iOS's own count for a task may leave out what came before it.
    @discardableResult
    func received(_ bytes: Int64, atLeast: Bool = false, of total: Int64?, for task: DownloadTask) -> Bool {
        guard let index = index(of: task.episode), let download = kept?[index],
              download.task == task, download.state == .downloading else { return false }
        let count = atLeast ? max(bytes, download.bytes) : bytes
        let length = total.flatMap { !atLeast || $0 >= download.bytes ? $0 : nil } ?? download.total
        guard count != download.bytes || length != download.total else { return false }
        kept?[index].bytes = count
        kept?[index].total = length
        return true
    }

    /// How much of its file has arrived, or is kept to go on from.
    func bytes(of task: DownloadTask) -> Int64 { find(task.episode)?.bytes ?? 0 }

    /// iOS has fetched this file, which it deletes once its report has been dealt with. A whole file is taken even from
    /// an earlier try: its report can come once another try has started.
    func finished(_ task: DownloadTask, file: URL, answer: DownloadAnswer) -> Outcome {
        guard (try? downloads()) != nil else { return keep(file, of: task, answer) ? .waiting : .failed(.other) }
        guard let download = find(task.episode), storedFile(of: download) == nil else { return .none }
        if task.prepared || download.prepared != nil {
            guard task == download.task, download.state == .downloading || download.state == .interrupted,
                  download.isRemoved != true else { return .none }
        }
        do {
            let size = Int64(try file.resourceValues(forKeys: [.fileSizeKey]).fileSize ?? 0)
            let verdict = answer.verdict(size: size)
            if case .whole(let ending) = verdict {
                if let pin = download.prepared, !pin.verifies(file, size: size) {
                    return fail(task, .unavailable)
                }
                let suffix = download.prepared?.format.lowercased() ?? ending
                let stored = folder.appending(path: "\(download.name).\(suffix)")
                // One that an earlier launch moved there, but couldn't record.
                try delete(stored)
                try FileManager.default.moveItem(at: file, to: stored)
                protect(stored)
                hasStored(stored, size: size, for: download)
                return .stored(bytes: size)
            }
            guard isWanted(task) else { return .none }
            if task.prepared, [401, 403].contains(answer.status), download.didRenewGrant != true {
                return interrupt(task, at: 0, resumeData: nil, startsAgain: true, renewGrant: true)
            }
            switch verdict {
            case .startAgain:
                return interrupt(task, at: 0, resumeData: nil, startsAgain: download.isResumed == true)
            case .notTheFile: return fail(task, .unavailable)
            case .tooLong, .whole: return fail(task, .other)
            }
        } catch {
            guard isWanted(task) else { return .none }
            return fail(task, Failure(error).isOutOfSpace ? .noSpace : .other)
        }
    }

    /// Keeps a whole file under its try, as what its download is called isn't known. The record has that too.
    private func keep(_ file: URL, of task: DownloadTask, _ answer: DownloadAnswer) -> Bool {
        guard let size = try? file.resourceValues(forKeys: [.fileSizeKey]).fileSize,
              case .whole(let ending) = answer.verdict(size: Int64(size)) else { return false }
        let name = "\(task.attempt).\(ending)"
        let kept = folder.appending(path: name)
        guard DownloadRecords.download(ofFile: name) != nil,
              (try? FileManager.default.moveItem(at: file, to: kept)) != nil else { return false }
        protect(kept)
        return true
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
        guard resumeData != nil || isCancelled || failure.isNetwork else {
            // Perhaps what it was to go on from was no use, as iOS may have deleted its part of the file. So it is
            // tried once from the start, and that can fail.
            guard download.isResumed == true else { return fail(task, .other) }
            return interrupt(task, at: 0, resumeData: nil, startsAgain: true)
        }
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

    func localCopy(of episode: String) -> DownloadCopy? {
        guard let url = copy(of: episode) else { return nil }
        return DownloadCopy(url: URL(filePath: url.path), manifest: find(episode)?.prepared)
    }

    /// The picture at this address, if it was kept with a download.
    func artwork(at address: URL) -> URL? {
        guard let all = try? downloads() else { return nil }
        return all.lazy.filter { $0.wanted.artwork == address }.map(artworkFile).first(where: exists)
    }

    /// The pictures still to be kept, by episode.
    func missingArtwork() -> [(episode: String, address: URL)] {
        ((try? downloads()) ?? []).compactMap { download in
            guard let address = download.wanted.artwork, !exists(artworkFile(of: download)) else { return nil }
            return (download.wanted.episode, address)
        }
    }

    /// Share only within this listener's folder. Each download keeps its own
    /// name so removing one episode never invalidates another episode's cover.
    func artworkToFetch() -> [URL] {
        var ready: [URL: URL] = [:]
        var missing: [URL: [URL]] = [:]
        for download in (try? downloads()) ?? [] {
            guard let address = download.wanted.artwork else { continue }
            let file = artworkFile(of: download)
            if exists(file) { ready[address] = file }
            else { missing[address, default: []].append(file) }
        }
        return missing.compactMap { address, files in
            guard let original = ready[address] else { return address }
            for file in files { linkArtwork(original, to: file) }
            return nil
        }
    }

    private func linkArtwork(_ original: URL, to file: URL) {
        do { try FileManager.default.linkItem(at: original, to: file) }
        catch {
            if (try? FileManager.default.copyItem(at: original, to: file)) != nil { protect(file) }
        }
    }

    func keepArtwork(_ picture: Data, at address: URL) {
        var original: URL?
        for download in (try? downloads()) ?? [] where download.wanted.artwork == address {
            let file = artworkFile(of: download)
            if exists(file) { original = file }
            else if let original { linkArtwork(original, to: file) }
            else if (try? picture.write(to: file, options: .atomic)) != nil {
                protect(file)
                original = file
            }
        }
    }

    func keepArtwork(_ picture: Data, for episode: String) {
        guard let download = find(episode) else { return }
        let file = artworkFile(of: download)
        guard (try? picture.write(to: file, options: .atomic)) != nil else { return }
        protect(file)
    }

    // MARK: - Helpers

    private func index(of episode: String) -> Int? {
        guard let kept else { return nil }
        if let i = indices[episode], kept.indices.contains(i), kept[i].wanted.episode == episode { return i }
        let index = kept.firstIndex { $0.wanted.episode == episode }
        indices[episode] = index
        return index
    }

    func find(_ episode: String) -> Download? { index(of: episode).flatMap { kept?[$0] } }

    /// It can be gone on from where it was only with what iOS gave for that.
    private func interrupt(
        _ task: DownloadTask, at bytes: Int64, resumeData: Data?, startsAgain: Bool = false, renewGrant: Bool = false
    ) -> Outcome {
        guard let download = find(task.episode) else { return .none }
        let file = resumeFile(of: download)
        var isKept = false
        if task.prepared {
            resumes[download.name]?.data = resumeData
            isKept = resumes[download.name]?.data != nil
        } else if let resumeData {
            isKept = (try? resumeData.write(to: file, options: .atomic)) != nil
            if isKept { protect(file) }
        }
        if !isKept { try? delete(file) }
        change(download) {
            $0.state = .interrupted
            if renewGrant { $0.didRenewGrant = true }
            $0.bytes = isKept ? bytes : 0
            $0.startsAgain = startsAgain ? true : nil
        }
        return .interrupted
    }

    /// Its whole file is now here, in this folder.
    private func hasStored(_ file: URL, size: Int64, for download: Download) {
        resumes[download.name] = nil
        change(download) {
            $0.state = .downloaded
            $0.bytes = size
            $0.total = size
            $0.file = file.lastPathComponent
            $0.verified = download.prepared.flatMap { PreparedFile(file, episode: download.wanted.episode, manifest: $0) }
            $0.reason = nil
            $0.startsAgain = nil
            $0.isKnownLost = nil
        }
        try? delete(resumeFile(of: download))
    }

    /// Preserve the verified pin and any resumable bytes through a temporary outage.
    func renewalUnavailable(_ download: Download) {
        guard download.state == .interrupted, download.prepared != nil else { return }
        change(download) { $0.reason = .unavailable }
    }

    private func fail(_ task: DownloadTask, _ reason: Download.Reason) -> Outcome {
        guard let download = find(task.episode) else { return .none }
        try? delete(resumeFile(of: download))
        resumes[download.name] = nil
        change(download) {
            $0.state = .failed
            $0.reason = reason
            $0.bytes = 0
        }
        return .failed(reason)
    }

    /// Changes a download, whether or not that can be written now.
    private func change(_ download: Download, _ change: (inout Download) -> Void) {
        guard var all = kept, let index = all.firstIndex(where: { $0.name == download.name }) else { return }
        change(&all[index])
        kept = all
        try? records.write(all)
        records.writeCopy(of: all[index])
    }

    /// Every file in the folder that is named as TinCan names a download's. Any other is none of its business.
    private func storedFiles() throws -> [StoredFile] {
        let keys: Set<URLResourceKey> = [.isRegularFileKey, .fileSizeKey]
        let urls = try FileManager.default.contentsOfDirectory(at: folder, includingPropertiesForKeys: Array(keys))
            .sorted { $0.lastPathComponent < $1.lastPathComponent }
        return try urls.compactMap { url in
            guard let download = DownloadRecords.download(ofFile: url.lastPathComponent) else { return nil }
            let values = try url.resourceValues(forKeys: keys)
            guard values.isRegularFile == true else { return nil }
            return StoredFile(url: url, download: download, size: Int64(values.fileSize ?? 0))
        }
    }

    private func deleteAudio(of download: Download) throws {
        for file in try storedFiles() where file.download == download.name && file.isAudio { try delete(file.url) }
    }

    private func storedFile(of download: Download) -> URL? {
        guard download.state == .downloaded, let name = download.file else { return nil }
        let file = folder.appending(path: name)
        if download.prepared != nil { return download.matchesReceipt(file) ? file : nil }
        do {
            // Single stat syscall for existence and size; if size is absent, nothing says it isn't whole.
            let size = try file.resourceValues(forKeys: [.fileSizeKey]).fileSize
            return size == nil || size == Int(clamping: download.bytes) ? file : nil
        } catch CocoaError.fileReadNoSuchFile {
            return nil
        } catch {
            return exists(file) ? file : nil
        }
    }

    private func resumeFile(of download: Download) -> URL { folder.appending(path: "\(download.name).resume") }

    private func artworkFile(of download: Download) -> URL { folder.appending(path: "\(download.name).artwork") }

    private func exists(_ file: URL) -> Bool { FileManager.default.fileExists(atPath: file.path) }

    /// Deletes the file, if it is there.
    private func delete(_ file: URL) throws {
        if exists(file) { try FileManager.default.removeItem(at: file) }
    }
}

/// Keep the original Downloads folder separate until the verified upgrade.
/// An account has a random directory ID, renewed after sign-out. Only this ID
/// needs to travel with iOS's tasks. Never put the listener in a task or log.
final class DownloadLibraries {
    private let root: URL
    private let protect: (URL) -> Void
    private(set) var active: DownloadStore?
    private(set) var library: UUID?
    private(set) var owner: String?
    var pending: [String: UUID] = [:]
    private var cachedAdopted: UUID?

    init(in root: URL, protect: @escaping (URL) -> Void = { _ in }) {
        self.root = root
        self.protect = protect
    }

    private func index(_ owner: String) -> URL {
        root.appending(path: "listener-" + listenerPathComponent(owner))
    }

    private func existing(_ owner: String) throws -> UUID? {
        do {
            return try JSONDecoder().decode(UUID.self, from: Data(contentsOf: index(owner)))
        } catch CocoaError.fileReadNoSuchFile {
            return nil
        }
    }

    func bind(_ owner: String?) throws {
        pending.removeAll()
        self.owner = owner
        active = nil
        library = nil
        guard let owner, !owner.isEmpty else { return }
        let id: UUID
        if let found = try existing(owner) {
            id = found
        } else {
            try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
            protect(root)
            id = UUID()
            try JSONEncoder().encode(id).write(to: index(owner), options: .atomic)
            protect(index(owner))
        }
        library = id
        active = DownloadStore(in: root.appending(path: id.uuidString), protect: protect)
    }

    /// Untagged URLSession tasks continue to belong to this exact directory,
    /// even before a page opens. After sign-out the directory is gone forever.
    private var adopted: URL { root.appending(path: "legacy-directory") }

    func transfer(_ description: String?) -> DownloadTransfer? {
        if let tagged = DownloadTransfer(description) { return tagged }
        guard let task = DownloadTask(description), UUID(uuidString: task.attempt) != nil else { return nil }
        if let id = cachedAdopted { return DownloadTransfer(id, task) }
        guard let id = try? JSONDecoder().decode(UUID.self, from: Data(contentsOf: adopted)) else { return nil }
        cachedAdopted = id
        return DownloadTransfer(id, task)
    }

    func adoptLegacy(_ legacy: DownloadStore) throws {
        guard let library, let active else { throw CocoaError(.fileWriteUnknown) }
        do {
            let previous = try JSONDecoder().decode(UUID.self, from: Data(contentsOf: adopted))
            cachedAdopted = previous
            guard previous == library else { return }
        } catch CocoaError.fileReadNoSuchFile {
            try active.importDownloads(from: legacy)
            try JSONEncoder().encode(library).write(to: adopted, options: .atomic)
            protect(adopted)
            cachedAdopted = library
        }
        try legacy.retireImportedDownloads()
    }

    /// The keychain cleanup marker survives until this succeeds. Remove the
    /// index last so a retry can find even a partially deleted directory.
    func clear(_ owner: String, cancel: (UUID) -> Void = { _ in }) throws {
        guard let id = try existing(owner) else { return }
        if id == library { try bind(nil) }
        cancel(id)
        do {
            try FileManager.default.removeItem(at: root.appending(path: id.uuidString))
        } catch CocoaError.fileNoSuchFile {
            // Already removed, or no download was ever started.
        }
        try FileManager.default.removeItem(at: index(owner))
    }

    /// iOS can wake the app without a page. An old transfer must never
    /// recreate a directory or look up its episode in another library.
    func forReport(_ transfer: DownloadTransfer) -> DownloadStore? {
        if transfer.library == library { return active }
        let folder = root.appending(path: transfer.library.uuidString)
        guard FileManager.default.fileExists(atPath: folder.path) else { return nil }
        let store = DownloadStore(in: folder, protect: protect)
        _ = try? store.downloads()
        return store
    }
}
