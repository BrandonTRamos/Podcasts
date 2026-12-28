import Foundation

/// Keeps the records of the downloads in their folder. `downloads.json` has
/// them all. Each also has a copy in a file of its own (`<name>.record`),
/// which is written far less often, to recover it from.
///
/// **Records that can't be read are not an empty list**, and neither are
/// damaged ones:
/// - If the file can't be read, as before the phone is first unlocked,
///   reading throws, and nothing is changed.
/// - If what is in it makes no sense, or it has gone while other files are
///   there, a copy of it is set aside, and the records are recovered from
///   their own copies. From then on, some may be missing (`mayBeMissing`).
/// - A record in it that this version of the app can't make out, as one from
///   a later version may be, is left in it as it is.
final class DownloadRecords {
    /// What the names of damaged records that were set aside start with. None is ever deleted.
    private static let damaged = "downloads-damaged-"
    private static let ending = "record"

    private let folder: URL
    private let protect: (URL) -> Void
    private let encoder = JSONEncoder()
    private let decoder = JSONDecoder()
    /// Those in the file that can't be made out, as they are there.
    private var unknown: [Data] = []
    /// How many were recovered, if the file had to be replaced.
    private(set) var recovered: Int?

    private var file: URL { folder.appending(path: "downloads.json") }

    init(in folder: URL, protect: @escaping (URL) -> Void) {
        self.folder = folder
        self.protect = protect
    }

    /// Which download a file in the folder is of, by its name. Nil if its name isn't one that TinCan gives such a file.
    static func download(ofFile name: String) -> String? {
        guard let dot = name.firstIndex(of: "."), UUID(uuidString: String(name[..<dot])) != nil else { return nil }
        return String(name[..<dot])
    }

    static func isRecord(_ file: String) -> Bool { file.hasSuffix(".\(ending)") }

    /// Oldest first, unless they had to be recovered.
    func read() throws -> [Download] {
        let stored: Data?
        do {
            stored = try Data(contentsOf: file)
        } catch CocoaError.fileReadNoSuchFile {
            stored = nil
        }
        guard let contents = stored else {
            let isInUse = try fileNames().contains {
                Self.download(ofFile: $0) != nil || $0.hasPrefix(Self.damaged)
            }
            return isInUse ? try recover() : []
        }
        if let decoded = try? decoder.decode([Download].self, from: contents) {
            unknown = []
            return decoded
        }
        guard let records = (try? JSONSerialization.jsonObject(with: contents)) as? [Any] else {
            return try recover()
        }
        var found: [Download] = []
        unknown = []
        for record in records {
            let data = try JSONSerialization.data(withJSONObject: record, options: .fragmentsAllowed)
            if let download = try? decoder.decode(Download.self, from: data) {
                found.append(download)
            } else {
                unknown.append(data)
            }
        }
        return found
    }

    func write(_ downloads: [Download]) throws {
        let contents: Data
        if unknown.isEmpty {
            contents = try encoder.encode(downloads)
        } else {
            let records = try downloads.map { try encoder.encode($0) } + unknown
            let totalBytes = records.reduce(2 + max(0, records.count - 1)) { $0 + $1.count }
            var buffer = Data()
            buffer.reserveCapacity(totalBytes)
            buffer.append(0x5B) // '['
            for (index, record) in records.enumerated() {
                if index > 0 { buffer.append(0x2C) } // ','
                buffer.append(record)
            }
            buffer.append(0x5D) // ']'
            contents = buffer
        }
        try contents.write(to: file, options: .atomic)
        protect(file)
    }

    /// Whether the file has records that this version of the app can't make out.
    var hasUnknown: Bool { !unknown.isEmpty }

    /// Whether there may be downloads that no record says anything of. Then a file with no record may be an episode.
    func mayBeMissing() throws -> Bool {
        if hasUnknown { return true }
        return try fileNames().contains { $0.hasPrefix(Self.damaged) }
    }

    // MARK: - Each record's own copy

    /// The download's own copy of its record, if it can be made out.
    func copy(of name: String) throws -> Download? {
        let file = copyFile(of: name)
        guard FileManager.default.fileExists(atPath: file.path) else { return nil }
        let contents = try Data(contentsOf: file)
        guard let download = try? decoder.decode(Download.self, from: contents) else { return nil }
        return download.name == name ? download : nil
    }

    /// If it can't be written now, the check at the next launch writes it.
    func writeCopy(of download: Download) {
        let file = copyFile(of: download.name)
        guard let contents = try? encoder.encode(download),
              (try? contents.write(to: file, options: .atomic)) != nil else { return }
        protect(file)
    }

    // MARK: - Helpers

    /// Reads the copies, and sets the file aside, before it is replaced. If any of that can't be done, nothing is.
    private func recover() throws -> [Download] {
        var found: [Download] = []
        for file in try fileNames().sorted() where Self.isRecord(file) {
            guard let name = Self.download(ofFile: file), let download = try copy(of: name) else { continue }
            found.append(download)
        }
        try setAside()
        unknown = []
        recovered = found.count
        // If this can't be done now, it is done with the next change, or the next launch recovers them again.
        try? write(found)
        return found
    }

    private func setAside() throws {
        let aside = folder.appending(path: "\(Self.damaged)\(UUID().uuidString).json")
        let earlier = try fileNames().filter { $0.hasPrefix(Self.damaged) }.map { folder.appending(path: $0) }
        if FileManager.default.fileExists(atPath: file.path) {
            // An earlier launch may have set it aside, but not been able to replace it.
            let isAside = earlier.contains {
                FileManager.default.contentsEqual(atPath: $0.path, andPath: file.path)
            }
            guard !isAside else { return }
            // Apple's file system can do this without needing more room.
            try FileManager.default.copyItem(at: file, to: aside)
        } else {
            guard earlier.isEmpty else { return }
            // There is nothing to keep, but this says from now on that records may be missing.
            try Data().write(to: aside, options: .withoutOverwriting)
        }
        protect(aside)
    }

    private func copyFile(of name: String) -> URL { folder.appending(path: "\(name).\(Self.ending)") }

    private func fileNames() throws -> [String] {
        try FileManager.default.contentsOfDirectory(atPath: folder.path)
    }
}

/// Which try at which download one of iOS's tasks is. iOS keeps this with the task, and it holds no address.
struct DownloadTask: Hashable {
    let attempt: String
    let episode: String
    let prepared: Bool

    init(attempt: String, episode: String, prepared: Bool = false) {
        self.prepared = prepared
        self.attempt = attempt
        self.episode = episode
    }

    /// From a task's description. Nil if it isn't one of these.
    init?(_ description: String?) {
        guard let parts = description?.split(separator: " ", maxSplits: 1), parts.count == 2 else { return nil }
        let prepared = parts[0].hasPrefix("prepared:")
        self.init(attempt: String(parts[0].dropFirst(prepared ? "prepared:".count : 0)),
                  episode: String(parts[1]), prepared: prepared)
    }

    var description: String { (prepared ? "prepared:" : "") + "\(attempt) \(episode)" }
}

/// The prefix is absent on transfers from the original, unassigned library.
struct DownloadTransfer {
    let library: UUID
    let task: DownloadTask

    init(_ library: UUID, _ task: DownloadTask) {
        self.library = library
        self.task = task
    }

    init?(_ description: String?) {
        guard let parts = description?.split(separator: ":", maxSplits: 1), parts.count == 2,
              let library = UUID(uuidString: String(parts[0])),
              let task = DownloadTask(String(parts[1])) else { return nil }
        self.init(library, task)
    }

    var description: String { "\(library.uuidString):\(task.description)" }
}

/// The download bridge reports codes only. Errors can contain private URLs.
enum DownloadAccess: Error {
    case replaced

    static func refusal(_ error: Error) -> String {
        if case DownloadAccess.replaced = error { return "REPLACED" }
        return Failure(error).isOutOfSpace ? "NO_SPACE" : "UNAVAILABLE"
    }
}
