import Foundation

/// Pending listening changes and one cached synced place per book, as `src/native/changes.ts` describes them.
/// Each is on the phone's storage before `add` returns, if it can be, so it outlasts the app and a restart.
///
/// The file has a change to a line, in the order they happened. A new one is added to its end. Any to be taken out
/// are left out of a new file, which then takes this one's place in one step. So if the app is ended at any
/// moment, no change is lost but one still being added. Those on a phone must stay readable: see
/// docs/iphone/listening-changes.md before changing what a line holds.
@MainActor
final class StoredChanges {
    private enum Recording: Hashable {
        case episode(owner: String?, id: String)
        case selection(owner: String)
        case sequence(owner: String, podcastId: String)
        case book(owner: String, id: String)
    }

    /// What a change of any kind has, then what this version knows of some kinds.
    private struct Change: Codable {
        let id: String
        /// In whole milliseconds since 1970: JavaScript writes it as the backend needs it.
        var at: Int
        let kind: String
        let episodeId: String
        let podcastId: String
        var position: Double?

        var owner: String?
        var bookId: String?
        var finished: Bool?
        /// An acknowledged place is still needed at load time, including offline.
        var synced: Bool?
        /// Absent for in-progress checkpoints, including those written by older builds.
        var sequenceState: String?
        var subscription: String?

        var recording: Recording {
            if kind == Self.selection, let owner { return .selection(owner: owner) }
            if kind == Self.sequence, let owner { return .sequence(owner: owner, podcastId: podcastId) }
            if kind == Self.book, let owner, let bookId { return .book(owner: owner, id: bookId) }
            return .episode(owner: owner, id: episodeId)
        }

        static let selection = "selection"
        static let sequence = "sequence"
        static let book = "book"
        static let position = "position"
        static let finished = "finished"
        static let taken = "taken"
        static let reached = "reached"

        /// This is all that is left to know once it has followed the other directly.
        func replaces(_ other: Change) -> Bool {
            kind == Self.position && other.kind == Self.position && recording == other.recording
        }
    }

    private struct Entry {
        let change: Change
        /// As it is in the file. A later version of the app may have put more in it than this one knows.
        let line: Data
        var isWritten: Bool
    }

    /// How long the file may get, in bytes, before it is written afresh without the places since replaced.
    static let longest = 64 * 1024

    /// Set on the main queue only after stopping the previous listener’s player.
    var episodeOwner: String?
    private let file: URL
    /// Every change, oldest first, once the file has been read. Until then, those made since, to go after them.
    private var entries: [Entry] = []
    /// Latest change time per recording, including changes already acknowledged this run.
    private var latest: [Recording: Int] = [:]
    /// The file has been read. One that can't be, as before the phone is first unlocked, is not an empty one.
    private var isRead = false
    /// The file still has changes that were to be removed.
    private var hasRemoved = false
    private var handle: FileHandle?
    private var size = 0
    private let encoder = JSONEncoder()
    private let decoder = JSONDecoder()
    private var batchDepth = 0
    private let report: (StaticString, Failure?) -> Void
    /// The latest try failed, and that has been reported. Those after it are not, as there is one every few seconds.
    private var isFailing = false

    /// `report` is told when changes can't be read or written, and why.
    init(file: URL, report: @escaping (StaticString, Failure?) -> Void) {
        self.file = file
        self.report = report
    }

    /// Groups adjacent additions (e.g. episode position + sequence checkpoint) into a single write and fsync.
    func performBatch(_ body: () -> Void) {
        batchDepth += 1
        defer {
            batchDepth -= 1
            if batchDepth == 0 && isRead { write() }
        }
        body()
    }

    /// Earlier builds require both episode fields to preserve an unknown kind when rewriting the file.
    func addBook(_ id: String, owner: String, position: Double, finished: Bool, at: Date) {
        add(Change.book, position, episodeId: "", podcastId: "", at: at, owner: owner, bookId: id, finished: finished)
    }

    /// This phone's active sequence, independent of which show's place changed last.
    /// An empty podcast ID hands playback back to ordinary episodes or books.
    func selectSequence(_ podcastId: String?) {
        guard let owner = episodeOwner else { return }
        try? orReport("listening changes not read") { try readFile() }
        let previous = entries.last { $0.change.recording == .selection(owner: owner) }
        let selected = podcastId ?? ""
        if isRead, (previous?.change.podcastId ?? "") == selected { return }
        add(Change.selection, nil, episodeId: "", podcastId: selected, at: Date(), owner: owner)
    }

    /// A complete replacement for the show's previous checkpoint, independent of episode history.
    func addSequence(_ position: Double, episodeId: String, podcastId: String, at: Date, sequenceState: String? = nil,
                     subscription: String? = nil) {
        guard let episodeOwner else { return }
        add(Change.sequence, position, episodeId: episodeId, podcastId: podcastId, at: at, owner: episodeOwner,
            sequenceState: sequenceState, subscription: subscription)
    }

    /// Keep the last confirmed identity and time for sync, even if the page was behind.
    func clearSequence(_ podcastId: String) {
        guard let owner = episodeOwner else { return }
        try? orReport("listening changes not read") { try readFile() }
        let key = Recording.sequence(owner: owner, podcastId: podcastId)
        guard let saved = entries.last(where: { $0.change.recording == key })?.change else { return }
        add(Change.sequence, saved.position, episodeId: saved.episodeId, podcastId: podcastId,
            at: Date(), owner: owner, sequenceState: "cleared", subscription: saved.subscription)
    }

    /// The listener's place in the episode got here at this time.
    func addPosition(_ position: Double, episodeId: String, podcastId: String, at: Date) {
        add(Change.position, position, episodeId: episodeId, podcastId: podcastId, at: at, owner: episodeOwner)
    }

    /// The episode played to its end, which was here, at this time.
    func addFinished(_ position: Double, episodeId: String, podcastId: String, at: Date) {
        add(Change.finished, position, episodeId: episodeId, podcastId: podcastId, at: at, owner: episodeOwner)
    }

    /// Keep an archive episode even when it is skipped before its position moves.
    func addReached(episodeId: String, podcastId: String, at: Date) {
        add(Change.reached, nil, episodeId: episodeId, podcastId: podcastId, at: at, owner: episodeOwner)
    }

    /// The episode was taken from the queue, to play it or to pass it over, at this time.
    func addTaken(episodeId: String, podcastId: String, at: Date) {
        add(Change.taken, nil, episodeId: episodeId, podcastId: podcastId, at: at, owner: episodeOwner)
    }

    /// The episodes that were taken from the queue, by any change still stored but these, by their IDs. An earlier
    /// run of the app can have stored some. If they can't be read, only those taken in this run are known.
    func taken(except known: Set<String>) -> Set<String> {
        try? orReport("listening changes not read") { try readFile() }
        var result = Set<String>()
        for entry in entries {
            let change = entry.change
            if change.owner == episodeOwner && change.kind == Change.taken && !known.contains(change.id) {
                result.insert(change.episodeId)
            }
        }
        return result
    }

    /// Read at load time, even if the page has not heard about the outgoing item's last save yet.
    func bookPlace(_ id: String, owner: String) throws -> (position: Double, finished: Bool)? {
        try orReport("listening changes not read") { try readFile() }
        guard let change = entries.last(where: { $0.change.recording == .book(owner: owner, id: id) })?.change,
              let position = change.position, let finished = change.finished else { return nil }
        return (position, finished)
    }

    struct SequenceState: Decodable {
        let podcastId: String
        let episodeId: String
        let position: Double
        let at: Int
        var sequenceState: String?
        var subscription: String?
    }

    /// Never let a list or subscription acknowledge a pending change. Return true
    /// only when another device has replaced this phone's active checkpoint.
    @discardableResult
    func reconcileSequence(owner: String, state: SequenceState, answering id: String?) throws -> Bool {
        guard episodeOwner == owner else { return false }
        var replaced = false
        try orReport("sequence not saved") {
            try readFile()
            let key = Recording.sequence(owner: owner, podcastId: state.podcastId)
            let previous = entries.last { $0.change.recording == key }?.change
            if let id {
                if previous?.id != id {
                    // A later offline decision still needs its own answer.
                    try keep { $0.recording != key || $0.id != id }
                    return
                }
            } else if let previous {
                guard previous.synced == true, previous.at < state.at else { return }
            }
            let change = Change(id: UUID().uuidString, at: state.at, kind: Change.sequence,
                                episodeId: state.episodeId, podcastId: state.podcastId,
                                position: state.position, owner: owner, synced: true, sequenceState: state.sequenceState,
                                subscription: state.subscription)
            let line = try encoder.encode(change)
            let original = entries
            insert(Entry(change: change, line: line, isWritten: false))
            do { try writeAfresh() } catch {
                entries = original
                throw error
            }
            replaced = previous?.at != state.at || previous?.episodeId != state.episodeId ||
                previous?.position != state.position || previous?.sequenceState != state.sequenceState
        }
        return replaced
    }

    struct BookState: Decodable {
        let bookId: String
        let position: Double
        let finished: Bool
        let at: Int
    }

    /// Replace just the answered change and cache the winner in the same atomic rewrite.
    /// A newer change may have arrived while the page was suspended. It stays in charge
    /// until the backend has answered it too, even if both have the same timestamp.
    @discardableResult
    func reconcile(owner: String, states: [BookState], answering id: String?) throws -> [BookState] {
        var applied: [BookState] = []
        try orReport("book places not saved") {
            try readFile()
            var next = entries
            if let id {
                guard states.count == 1, let index = next.firstIndex(where: {
                    $0.change.id == id && $0.change.recording == .book(owner: owner, id: states[0].bookId)
                }) else { return }
                next.remove(at: index)
            }
            for state in states {
                let key = Recording.book(owner: owner, id: state.bookId)
                if let previous = next.last(where: { $0.change.recording == key })?.change {
                    guard previous.synced == true, previous.at <= state.at else { continue }
                    if id == nil, previous.at == state.at, previous.position == state.position,
                       previous.finished == state.finished {
                        continue
                    }
                    next.removeAll { $0.change.recording == key }
                }
                applied.append(state)
                let change = Change(id: UUID().uuidString, at: state.at, kind: Change.book, episodeId: "",
                                    podcastId: "", position: state.position, owner: owner, bookId: state.bookId,
                                    finished: state.finished, synced: true)
                next.append(Entry(change: change, line: try encoder.encode(change), isWritten: false))
            }
            guard id != nil || !applied.isEmpty else { return }
            let original = entries
            entries = next
            do { try writeAfresh() } catch {
                entries = original
                throw error
            }
        }
        return applied
    }

    /// Keep the original IDs, timestamps and any fields this build does not know.
    /// A legacy book change already carries its TinCan subject.
    func adoptLegacy(owner: String) throws {
        try readFile()
        var next = entries
        for (index, entry) in entries.enumerated() {
            var change = entry.change
            guard change.owner == nil, [Change.position, Change.finished, Change.taken].contains(change.kind),
                  var fields = try JSONSerialization.jsonObject(with: entry.line) as? [String: Any],
                  fields["owner"] == nil else { continue }
            fields["owner"] = owner
            change.owner = owner
            let line = try JSONSerialization.data(withJSONObject: fields)
            next[index] = Entry(change: change, line: line, isWritten: false)
        }
        guard next.contains(where: { !$0.isWritten }) else { return }
        let before = entries
        entries = next
        do { try writeAfresh() } catch {
            entries = before
            throw error
        }
        for entry in entries where entry.change.owner == owner && entry.change.synced != true {
            let key = entry.change.recording
            latest[key] = max(latest[key] ?? 0, entry.change.at)
        }
    }

    /// Only this listener's changes. A nil owner reads legacy records for migration.
    func read(owner: String? = nil) throws -> [[String: Any]] {
        try orReport("listening changes not read") { try readFile() }
        write()
        return entries.compactMap { entry in
            if entry.change.owner != owner { return nil }
            return (try? JSONSerialization.jsonObject(with: entry.line)) as? [String: Any]
        }
    }

    /// Removes the changes with these IDs, if they are still there.
    func remove(_ ids: Set<String>) throws {
        try orReport("listening changes not removed") {
            try readFile()
            try keep { !ids.contains($0.id) }
        }
    }

    /// Never discard unreadable or unassigned changes while clearing one account.
    func forget(podcastId: String?, owner: String? = nil, includeBooks: Bool = true) throws {
        try orReport("listening changes not forgotten") {
            try readFile()
            try keep { change in
                if change.owner != owner || (!includeBooks && change.kind == Change.book) { return true }
                return podcastId != nil && change.podcastId != podcastId
            }
        }
    }

    /// It is never made before one already made to the same episode. Sent to the backend after a later one, even one
    /// to another field, it would lose to it. An end can be heard of late, and the phone's clock can be put back.
    private func add(_ kind: String, _ position: Double?, episodeId: String, podcastId: String, at date: Date,
                     owner: String? = nil, bookId: String? = nil, finished: Bool? = nil,
                     sequenceState: String? = nil, subscription: String? = nil) {
        // First, for the times in it. If it can't be read, the change waits here, as one that can't be written does.
        try? orReport("listening changes not read") { try readFile() }
        let at = Int((date.timeIntervalSince1970 * 1000).rounded())
        var change = Change(
            id: UUID().uuidString, at: at, kind: kind,
            episodeId: episodeId, podcastId: podcastId, position: position, owner: owner, bookId: bookId,
            finished: finished, sequenceState: sequenceState, subscription: subscription
        )
        if let previous = latest[change.recording] {
            // Order same-millisecond decisions without borrowing another device's clock.
            change.at = max(at, kind == Change.sequence ? previous + 1 : previous)
        }
        do {
            insert(Entry(change: change, line: try encoder.encode(change), isWritten: false))
        } catch {
            failed("listening change not made", error)
        }
        if isRead && batchDepth == 0 { write() }
    }

    private func orReport(_ what: StaticString, _ action: () throws -> Void) throws {
        do {
            try action()
        } catch {
            failed(what, error)
            throw error
        }
    }

    private func failed(_ what: StaticString, _ error: Error) {
        if !isFailing { report(what, Failure(error)) }
        isFailing = true
    }

    private func insert(_ entry: Entry) {
        let change = entry.change
        // Independent sequence records must not split one stretch of offline
        // episode progress into a history write for every five-second tick.
        if change.kind == Change.position,
           let prior = entries.lastIndex(where: { $0.change.kind != Change.sequence && $0.change.kind != Change.selection }),
           change.replaces(entries[prior].change) {
            entries.remove(at: prior)
        }
        // Consecutive ticks replace one another. Distinct pending decisions
        // (another episode, a boundary or a clear) replay in journal order.
        if change.kind == Change.selection {
            entries.removeAll { $0.change.recording == change.recording }
        } else if change.kind == Change.sequence,
                  let index = entries.lastIndex(where: { $0.change.recording == change.recording }) {
            let prior = entries[index].change
            if prior.synced == true || change.synced == true ||
                (prior.episodeId == change.episodeId && prior.sequenceState == change.sequenceState) {
                entries.remove(at: index)
            }
        }
        entries.append(entry)
        // Only this device's own changes constrain the order of subsequent saves.
        if change.synced != true {
            latest[change.recording] = max(change.at, latest[change.recording] ?? change.at)
        }
    }

    private func keep(_ isKept: (Change) -> Bool) throws {
        let kept = entries.filter { isKept($0.change) }
        guard kept.count < entries.count || hasRemoved else { return }
        entries = kept
        hasRemoved = true
        try writeAfresh()
    }

    // MARK: - The file

    private func readFile() throws {
        guard !isRead else { return }
        let contents: Data
        do {
            contents = try Data(contentsOf: file)
        } catch CocoaError.fileReadNoSuchFile {
            contents = Data()
        }
        let made = entries
        var ids = Set<String>()
        entries = []
        for slice in contents.split(separator: 0x0A) {
            guard let change = try? decoder.decode(Change.self, from: slice) else {
                report("listening change cut short", nil)
                continue
            }
            // Written again, as it wasn't certain that it had been the first time.
            guard ids.insert(change.id).inserted else { continue }
            insert(Entry(change: change, line: Data(slice), isWritten: true))
        }
        for entry in made { insert(entry) }
        isRead = true
    }

    /// Brings the file up to date, as far as it can be now. Whatever can't be done is left for next time.
    private func write() {
        do {
            try append()
            let needed = entries.reduce(0) { $0 + $1.line.count }
            if hasRemoved || (size > Self.longest && size > 2 * needed) { try writeAfresh() }
            isFailing = false
        } catch {
            failed("listening changes not written", error)
        }
    }

    /// Adds to the file whatever it doesn't have yet.
    private func append() throws {
        let new = entries.indices.filter { !entries[$0].isWritten }
        guard !new.isEmpty else { return }
        let handle = try openFile()
        var bytes = Data()
        bytes.reserveCapacity(new.reduce(1) { $0 + 1 + entries[$1].line.count })
        for index in new {
            // First, to end a line that was cut short.
            bytes.append(0x0A)
            bytes.append(entries[index].line)
        }
        bytes.append(0x0A)
        do {
            size = Int(try handle.seekToEnd()) + bytes.count
            try handle.write(contentsOf: bytes)
            try handle.synchronize()
        } catch {
            self.handle = nil
            throw error
        }
        for index in new { entries[index].isWritten = true }
    }

    private func openFile() throws -> FileHandle {
        if let handle { return handle }
        try makeFolder()
        if !FileManager.default.fileExists(atPath: file.path) {
            // Never over one that is there after all.
            try Data().write(to: file, options: .withoutOverwriting)
        }
        try protect(file)
        let opened = try FileHandle(forWritingTo: file)
        handle = opened
        return opened
    }

    /// Writes a new file of every change, and puts it in this one's place.
    private func writeAfresh() throws {
        try makeFolder()
        let new = file.appendingPathExtension("new")
        var bytes = Data()
        bytes.reserveCapacity(entries.reduce(0) { $0 + $1.line.count + 1 })
        for entry in entries {
            bytes.append(entry.line)
            bytes.append(0x0A)
        }
        try bytes.write(to: new)
        try protect(new)
        let written = try FileHandle(forWritingTo: new)
        try written.synchronize()
        try written.close()
        guard rename(new.path, file.path) == 0 else { throw POSIXError(POSIXErrorCode(rawValue: errno) ?? .EIO) }
        // The old one would go on writing to the file that has been replaced.
        handle = nil
        size = bytes.count
        hasRemoved = false
        for index in entries.indices { entries[index].isWritten = true }
    }

    private func makeFolder() throws {
        try FileManager.default.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
    }

    /// Lets the file be used while the phone is locked, once it has been unlocked since it was started. Keeps it out
    /// of backups: changes brought back from one would be old.
    private func protect(_ file: URL) throws {
        #if os(iOS)
        try FileManager.default.setAttributes(
            [.protectionKey: FileProtectionType.completeUntilFirstUserAuthentication], ofItemAtPath: file.path
        )
        #endif
        var attributes = URLResourceValues()
        attributes.isExcludedFromBackup = true
        var excluded = file
        try excluded.setResourceValues(attributes)
    }
}
