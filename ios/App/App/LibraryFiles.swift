import Foundation
import CryptoKit

/// Owner metadata is independent of the web view: iOS may discard that storage between logout steps.
struct LibraryFiles {
    let root: URL
    enum Conflict: Error { case ownership, copy }
    private struct State: Codable {
        var original: String?
        var pending: String?
        var admission: String?
    }

    private var manifest: URL { root.appending(path: "libraries.json") }
    private func read() throws -> State {
        do { return try JSONDecoder().decode(State.self, from: Data(contentsOf: manifest)) }
        catch CocoaError.fileReadNoSuchFile { return State() }
    }

    private func protect(_ file: URL) throws {
        #if os(iOS)
        try FileManager.default.setAttributes(
            [.protectionKey: FileProtectionType.completeUntilFirstUserAuthentication], ofItemAtPath: file.path
        )
        #endif
        var url = file
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        try url.setResourceValues(values)
    }

    private func write(_ state: State) throws {
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
        let bytes = try JSONEncoder().encode(state)
        try bytes.write(to: manifest, options: .atomic)
        try protect(manifest)
        guard try Data(contentsOf: manifest) == bytes else { throw Conflict.copy }
    }

    func pending() throws -> String? { try read().pending }

    // A negative server answer invalidates even the last offline grant before the page sees it.
    func confirm(_ owner: String, original: Bool) throws {
        if !original, try read().original == owner {
            try revoke()
            throw Conflict.ownership
        }
    }

    // This pool renews the expiring bearer with the same per-sign-in refresh secret.
    // Only a verified opening can bind that secret. A replacement sign-in must prove itself again.
    func admit(_ owner: String, original: Bool, session: String, authenticated: Bool) throws {
        var state = try read()
        guard !owner.isEmpty, !session.isEmpty, state.pending == nil else { throw Conflict.ownership }
        let digest = Self.key("\(owner.utf8.count):\(owner):\(original):\(session)")
        if authenticated {
            state.admission = digest
            try write(state)
        } else {
            guard state.admission == digest else { throw Conflict.ownership }
        }
    }

    func revoke() throws {
        var state = try read()
        if state.admission != nil {
            state.admission = nil
            try write(state)
        }
    }

    func prepare(_ owner: String) throws {
        var state = try read()
        guard !owner.isEmpty, state.pending == nil || state.pending == owner else { throw Conflict.ownership }
        state.admission = nil
        state.pending = owner
        try write(state)
    }

    func finish(_ owner: String?) throws {
        var state = try read()
        guard state.pending == owner else { throw Conflict.ownership }
        if owner != nil {
            state.pending = nil
            try write(state)
        }
    }

    static func key(_ owner: String) -> String {
        SHA256.hash(data: Data(owner.utf8)).map { String(format: "%02x", $0) }.joined()
    }

    func folder(_ owner: String) -> URL { root.appending(path: "Listeners/\(Self.key(owner))") }

    /// The legacy download directory stays in place for tasks already handed to iOS. Only this permanent
    /// mapping can open it. Copy the small files byte for byte before marking, including unknown journal fields.
    func open(_ owner: String, original: Bool, verified: Bool) throws -> URL {
        var state = try read()
        guard !owner.isEmpty, state.pending == nil else { throw Conflict.ownership }
        let folder = folder(owner)
        let files = FileManager.default
        try files.createDirectory(at: folder, withIntermediateDirectories: true)
        if !original {
            guard state.original != owner else { throw Conflict.ownership }
            return folder
        }
        if let known = state.original {
            guard known == owner else { throw Conflict.ownership }
            return folder
        }
        guard verified else { throw Conflict.ownership }
        for name in ["listening-changes.jsonl", "playback-log.jsonl", "playback-runs.json"] {
            let source = root.appending(path: name)
            let destination = folder.appending(path: name)
            let bytes: Data
            do { bytes = try Data(contentsOf: source) }
            catch CocoaError.fileReadNoSuchFile { continue }
            do {
                guard try Data(contentsOf: destination) == bytes else { throw Conflict.copy }
            } catch CocoaError.fileReadNoSuchFile {
                try bytes.write(to: destination, options: .atomic)
                guard try Data(contentsOf: destination) == bytes else { throw Conflict.copy }
            }
            try protect(destination)
        }
        state.original = owner
        try write(state)
        return folder
    }
}

/// Pre-upgrade tasks use only the UUID and episode ID. A malformed new label must never fall back to legacy.
struct LibraryTask {
    let key: String
    let task: DownloadTask
    var description: String { "v2:\(key):\(task.description)" }

    init(key: String, task: DownloadTask) {
        self.key = key
        self.task = task
    }

    init?(_ label: String?) {
        guard let label else { return nil }
        let raw: String
        if label.hasPrefix("v2:") {
            let parts = label.split(separator: ":", maxSplits: 2, omittingEmptySubsequences: false)
            guard parts.count == 3 else { return nil }
            key = String(parts[1])
            guard key == "legacy" || (key.count == 64 && key.allSatisfy(\.isHexDigit)) else { return nil }
            raw = String(parts[2])
        } else {
            key = "legacy"
            raw = label
        }
        guard let parsed = DownloadTask(raw), UUID(uuidString: parsed.attempt) != nil else { return nil }
        task = parsed
    }
}
