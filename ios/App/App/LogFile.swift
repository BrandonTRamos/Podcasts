import Foundation

/// Keeps the native lines of the playback log until JavaScript has stored
/// them, in a file of limited size: one JSON object a line, after one that
/// says where the numbering has got to.
///
/// Lines are numbered one by one, and no number is ever used again, as
/// JavaScript goes by them. If that can't be kept to, the numbering gets a
/// new name. The file is replaced only as a whole. One that can't be read,
/// as before the phone is first unlocked, is left alone, and lines wait in
/// memory until it can be.
///
/// Use it from one thread at a time, as `PlaybackLog` does.
final class LogFile {
    struct Line: Codable, Equatable {
        var number: Int
        /// When it happened, in milliseconds since 1970.
        let at: Int
        let text: String
        let episode: String?
    }

    private struct Head: Codable {
        /// The numbering's name.
        let log: String
        /// JavaScript has stored the lines up to this one.
        var stored: Int
    }

    /// The most lines to wait in memory for a file that can't be read.
    private static let mostWaiting = 200

    private let file: URL
    private let limit: Int
    private let protect: (URL) -> Void
    private let encoder = JSONEncoder()
    private let decoder = JSONDecoder()
    private var handle: FileHandle?
    /// Nil until the file has been read, or found not to be there.
    private var head: Head?
    /// Those not yet stored, as they are in the file, or should be.
    private var lines: [Line] = []
    /// Those without a number yet.
    private var waiting: [Line] = []
    /// How many bytes those in `lines` and the head take in the file.
    private var size = 0
    /// The file has all that it should, so a line can be added to its end.
    private var isWhole = false

    /// `protect` gives a file whatever protection it needs. It is called each time the file is replaced, as that can
    /// lose what it had. `limit` is in bytes.
    init(at file: URL, limit: Int = 256 * 1024, protect: @escaping (URL) -> Void = { _ in }) {
        self.file = file
        self.limit = limit
        self.protect = protect
    }

    /// Adds a line, which is in the file once this returns. If it can't be, it is tried again with the next.
    func add(_ text: String, episode: String?, at date: Date) {
        let at = Int((date.timeIntervalSince1970 * 1000).rounded())
        waiting.append(Line(number: 0, at: at, text: text, episode: episode))
        if waiting.count > Self.mostWaiting { waiting.removeFirst() }
        try? save()
    }

    /// The numbering's name and every line not yet stored, oldest first. If any had to be dropped to keep to the
    /// limit, the first says how many. Throws if they can't be read, or aren't all in the file: the number of one that
    /// isn't could be used again after the next launch.
    func read() throws -> (log: String, lines: [Line]) {
        try save()
        guard let head else { throw CocoaError(.fileReadUnknown) }
        guard let first = lines.first, first.number > head.stored + 1 else { return (head.log, lines) }
        let dropped = first.number - head.stored - 1
        let text = "lines dropped to save space count=\(dropped)"
        return (head.log, [Line(number: first.number - 1, at: first.at, text: text, episode: nil)] + lines)
    }

    /// JavaScript has stored the lines of the numbering `log` up to this one, so they can go.
    func stored(log: String, through number: Int) throws {
        try load()
        guard let head, head.log == log, number > head.stored else { return }
        self.head = Head(log: log, stored: min(number, lastNumber))
        lines.removeAll { $0.number <= number }
        isWhole = false
        try save()
    }

    private var lastNumber: Int { max(lines.last?.number ?? 0, head?.stored ?? 0) }

    private func load() throws {
        guard head == nil else { return }
        let newLog = String(UUID().uuidString.prefix(8))
        guard FileManager.default.fileExists(atPath: file.path) else {
            head = Head(log: newLog, stored: 0)
            return
        }
        // This throws if the file can't be read yet.
        let data = try Data(contentsOf: file)
        let parts = data.split(separator: 0x0A)
        let found = parts.first.flatMap { try? decoder.decode(Head.self, from: $0) }
        // Neither the head nor a line that the last run was stopped in the middle of can be read as a line.
        lines = parts.compactMap { try? decoder.decode(Line.self, from: $0) }
        head = found ?? Head(log: newLog, stored: (lines.first?.number ?? 1) - 1)
        size = data.count
        isWhole = found != nil && data.last == 0x0A
    }

    /// Brings the file up to date.
    private func save() throws {
        try load()
        var new = Data()
        for var line in waiting {
            line.number = lastNumber + 1
            lines.append(line)
            new.append(encode(line))
        }
        waiting = []
        size += new.count
        if size > limit { dropOldest() }
        if !isWhole {
            try replaceFile()
        } else if !new.isEmpty {
            try append(new)
        }
    }

    /// Keeps the newest lines, down to about half the limit, so that this is seldom done.
    private func dropOldest() {
        var first = lines.count
        size = 0
        while first > 0, size < limit / 2 {
            first -= 1
            size += encode(lines[first]).count
        }
        lines.removeFirst(first)
        isWhole = false
    }

    private func append(_ data: Data) throws {
        do {
            let open = try handle ?? FileHandle(forWritingTo: file)
            handle = open
            try open.seekToEnd()
            try open.write(contentsOf: data)
            try open.synchronize()
        } catch {
            // Some of it may have been written.
            isWhole = false
            handle = nil
            throw error
        }
    }

    private func replaceFile() throws {
        guard let head else { return }
        var data = encode(head)
        for line in lines { data.append(encode(line)) }
        let new = file.appendingPathExtension("new")
        try data.write(to: new)
        protect(new)
        let written = try FileHandle(forWritingTo: new)
        try written.synchronize()
        try written.close()
        guard rename(new.path, file.path) == 0 else { throw CocoaError(.fileWriteUnknown) }
        protect(file)
        // The old one is still of the file replaced.
        handle = nil
        size = data.count
        isWhole = true
    }

    private func encode(_ value: some Encodable) -> Data {
        // Neither of the two things encoded here can fail to be.
        var data = (try? encoder.encode(value)) ?? Data()
        data.append(0x0A)
        return data
    }
}
