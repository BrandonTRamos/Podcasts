import Foundation

/// One run of the app, as it last wrote of itself. What it was doing then is
/// all there is to go by if it ended without a word.
struct Run: Codable, Equatable {
    /// Tells it from any other in the log.
    let id: String
    let build: String
    /// iOS's number for its process. It uses them again for later ones.
    let process: Int32
    let started: Date
    /// When it last wrote here. It ended some time after that.
    var lastSeen: Date
    /// iOS's name for its window, which can be the same in later runs, until the app is closed from the app switcher.
    var scene: String?
    var episode: String?
    var position: Double?
    var doing = PlaybackStatus.paused
    var isInBackground = false
    /// When iOS told it that it was ending.
    var toldOfEnd: Date?
    /// When iOS said, as it ran, that it had been closed from the app switcher.
    var closed: Date?

    init(id: String, build: String, process: Int32, started: Date) {
        self.id = id
        self.build = build
        self.process = process
        self.started = started
        lastSeen = started
    }

    /// The longest that a run carries on, in seconds, if closing it is what ended it.
    private static let longestAfterClosing: TimeInterval = 5

    /// What the next launch says of how it ended, which is only what iOS said
    /// as it ran. iOS seldom says anything. Then the cause is unknown: iOS or
    /// the listener may have ended it, or it crashed, or the phone went off.
    /// A crash is never guessed at: iOS may report one later (`CrashReports`).
    var howItEnded: (what: StaticString, details: LogDetails) {
        var details: LogDetails = [
            "run": .run(id), "build": .version(build), "seen": .time(lastSeen),
            "app": isInBackground ? "background" : "foreground", "was": .word(doing.word)
        ]
        if let position { details.add("t", .seconds(position)) }
        if let closed, lastSeen.timeIntervalSince(closed) < Self.longestAfterClosing {
            return ("last run was closed from the app switcher, iOS said", details)
        }
        if toldOfEnd != nil { return ("last run was told by iOS that it was ending, but not why", details) }
        return ("last run ended without a word, cause unknown", details)
    }
}

/// This run of the app and those before it, kept in a file of their own, so
/// that letting go of old lines of the log loses nothing of them.
///
/// The file can't be read before the phone is first unlocked. It is left
/// alone until then.
///
/// Use it from one thread at a time, as `PlaybackLog` does.
final class RunHistory {
    /// Which run was closed from the app switcher.
    enum Closed: Equatable {
        case thisRun
        /// iOS says this only at the next launch if the app wasn't running. So it may be what ended that run, or it may
        /// have been done once something else had.
        case earlierRun(Run)
        case unknown
    }

    private static let mostEarlier = 10

    private let file: URL
    private let protect: (URL) -> Void
    private let encoder = JSONEncoder()
    private let decoder = JSONDecoder()
    private(set) var current: Run
    /// Oldest first. Nil until they have been read.
    private(set) var earlier: [Run]?

    /// `protect` gives a file whatever protection it needs, each time it is replaced.
    init(in file: URL, current: Run, protect: @escaping (URL) -> Void = { _ in }) {
        self.file = file
        self.current = current
        self.protect = protect
    }

    /// Reads the earlier runs, unless they have been. True if this is when they were.
    func readEarlier() -> Bool {
        guard earlier == nil else { return false }
        guard FileManager.default.fileExists(atPath: file.path) else {
            earlier = []
            return true
        }
        guard let data = try? Data(contentsOf: file) else { return false }
        earlier = ((try? decoder.decode([Run].self, from: data)) ?? []).suffix(Self.mostEarlier)
        return true
    }

    /// Changes this run, which is seen now, and keeps it. If that can't be done, the next change keeps both.
    func update(at date: Date = Date(), _ change: (inout Run) -> Void) {
        change(&current)
        current.lastSeen = date
        guard let earlier, let data = try? encoder.encode(earlier + [current]) else { return }
        guard (try? data.write(to: file, options: .atomic)) != nil else { return }
        protect(file)
    }

    /// iOS says that the app, with this window, was closed from the app switcher.
    func closed(scene: String, at date: Date = Date()) -> Closed {
        if scene == current.scene {
            update(at: date) { $0.closed = date }
            return .thisRun
        }
        return earlier?.last { $0.scene == scene }.map(Closed.earlierRun) ?? .unknown
    }

    /// The earlier run that iOS's report is about, if it can be no other: the process's number may have been used again.
    func earlierRun(process: Int32?, build: String, during time: DateInterval) -> Run? {
        guard let process, let earlier else { return nil }
        // Each had ended by the time that the next started.
        let ends = earlier.dropFirst().map(\.started) + [current.started]
        let found = zip(earlier, ends).filter { run, end in
            run.process == process && run.build == build && time.end >= run.started && time.start <= end
        }
        return found.count == 1 ? found[0].0 : nil
    }
}
