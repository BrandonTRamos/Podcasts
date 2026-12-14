import UIKit

/// The playback log's native half: what happens to the app and its audio,
/// written as it happens, whether or not JavaScript is running.
///
/// **To write a line, from any Swift code and any thread:**
///
///     PlaybackLog.shared.record("output changed", ["why": .whole(2)])
///
/// The words and names have to be written out in the code, and each value is
/// a `LogValue`, so a line can't hold an address. It ends with the episode
/// that was loaded at the time (`at`). One about another episode names it:
/// `about: .episode(id)`. Give `at` if the line is written some time after
/// what it is about, as it is once another queue has been waited for.
///
/// Each line is on the phone's storage before `record` returns, so it
/// survives iOS ending the app. That works while the phone is locked too. The
/// log has room for 300 lines in all, so nothing should write one every few
/// seconds.
///
/// `LogFile` keeps the lines until JavaScript has stored them
/// (`PlaybackLogPlugin`). `RunHistory` keeps what the next launch needs to say
/// how this run ended.
final class PlaybackLog: @unchecked Sendable {
    static let shared = PlaybackLog()

    enum Subject {
        /// The episode that was loaded at the time, or none if none was.
        case loadedEpisode
        /// This one, by TinCan's ID for it, or none.
        case episode(String?)
    }

    /// All that can change is used on this queue alone, but `observers`, set once.
    private let queue = DispatchQueue(label: "com.brandontramos.tincan.playback-log")
    private var file: LogFile
    private var runs: RunHistory
    private var episodes = LoadedEpisodes()
    private var onLines: (@MainActor () -> Void)?
    private var willTellOfLines = false
    private var observers: [NSObjectProtocol] = []

    private static let folder = URL.applicationSupportDirectory.appending(path: "Unbound")

    private init() {
        // It may not be there at the first launch.
        try? FileManager.default.createDirectory(at: Self.folder, withIntermediateDirectories: true)
        file = LogFile(at: Self.folder.appending(path: "playback-log.jsonl"), protect: Self.protect)
        let run = Run(
            id: String(UUID().uuidString.prefix(8)),
            build: Bundle.main.infoDictionary?["CFBundleVersion"] as? String ?? "",
            process: ProcessInfo.processInfo.processIdentifier,
            started: Date()
        )
        runs = RunHistory(in: Self.folder.appending(path: "playback-runs.json"), current: run, protect: Self.protect)
    }

    /// Start an independent run history. A late line must not inherit an earlier listener's loaded episode.
    func select(_ library: URL?) {
        queue.sync {
            let folder = library ?? Self.folder
            let previous = runs.current
            var run = Run(id: String(UUID().uuidString.prefix(8)), build: previous.build,
                          process: previous.process, started: Date())
            run.isInBackground = previous.isInBackground
            run.scene = previous.scene
            episodes = LoadedEpisodes()
            file = LogFile(at: folder.appending(path: "playback-log.jsonl"), protect: Self.protect)
            runs = RunHistory(in: folder.appending(path: "playback-runs.json"), current: run, protect: Self.protect)
            happened("library opened", ["run": .run(run.id), "build": .version(run.build)])
        }
    }

    /// Writes of this launch and how the last run ended, and of what becomes of the app from here on. Call it once, as
    /// the app launches.
    @MainActor
    func start() {
        let isInBackground = UIApplication.shared.applicationState == .background
        let ios = UIDevice.current.systemVersion
        queue.sync {
            let run = runs.current
            happened("launch", ["run": .run(run.id), "build": .version(run.build), "ios": .version(ios)]) {
                $0.isInBackground = isInBackground
            }
        }
        // These two alone say that the app has left or come back. As the owner locks their iPhone, it is first
        // reported locked, and then inactive, active for a moment, and inactive again, before it goes to the
        // background (docs/iphone/native-audio.md). So `isActive` would say nothing.
        observe(UIApplication.didEnterBackgroundNotification, "app to background") { $0.isInBackground = true }
        observe(UIApplication.willEnterForegroundNotification, "app to foreground") { $0.isInBackground = false }
        // Only on a phone with a passcode. The second often comes twice.
        observe(UIApplication.protectedDataWillBecomeUnavailableNotification, "phone locked")
        observe(UIApplication.protectedDataDidBecomeAvailableNotification, "phone unlocked")
        observe(UIApplication.didReceiveMemoryWarningNotification, "memory warning")
        // Not sent when iOS ends an app that is suspended, nor each time that one is closed from the app switcher.
        observe(UIApplication.willTerminateNotification, "iOS says that the app is ending") { $0.toldOfEnd = Date() }
        // Either the listener closed it, or iOS wanted its memory.
        observe(UIScene.didDisconnectNotification, "window disconnected")
    }

    func record(
        _ what: StaticString, at: Date = Date(), about subject: Subject = .loadedEpisode, _ details: LogDetails = [:]
    ) {
        queue.sync { happened(what, at: at, about: subject, details) }
    }

    // MARK: - What the player tells it

    /// This is the episode loaded from now on, or none.
    func loaded(_ episode: String?, at: Date) {
        queue.sync {
            episodes.changed(to: episode, at: at)
            update {
                $0.episode = EpisodeName.inLog(episode)
                $0.position = nil
                $0.doing = .paused
            }
        }
    }

    /// What the loaded episode is doing and where it is, for the next launch to give if this run ends without a word.
    /// Call it when that changes, and now and then while it plays.
    func playback(_ status: PlaybackStatus, at position: Double?) {
        queue.sync {
            let isNew = status != runs.current.doing || position != runs.current.position
            guard isNew || status == .playing || status == .waiting else { return }
            update {
                $0.doing = status
                $0.position = position
            }
        }
    }

    // MARK: - How runs end

    /// The app's window, by iOS's name for it.
    func connected(scene: String) {
        queue.sync {
            update {
                $0.scene = scene
                $0.closed = nil
            }
        }
    }

    /// iOS says that the app was closed from the app switcher: now, or, at launch, some time before.
    func closed(scene: String) {
        queue.sync {
            switch runs.closed(scene: scene) {
            case .thisRun:
                happened("closed from the app switcher, iOS says")
            case .earlierRun(let run):
                happened(
                    "an earlier run was closed from the app switcher, perhaps after it had ended, iOS says",
                    about: .episode(run.episode), ["run": .run(run.id)]
                )
            case .unknown:
                happened("closed from the app switcher, in a run not known, iOS says", about: .episode(nil))
            }
        }
    }

    /// iOS reports how an earlier run ended, perhaps long after. The line names the run if it can be no other.
    func reported(
        _ what: StaticString, process: Int32?, build: String, during time: DateInterval, _ details: LogDetails = [:]
    ) {
        queue.sync {
            let run = runs.earlierRun(process: process, build: build, during: time)
            let about: LogDetails = [
                "run": run.map { LogValue.run($0.id) } ?? "unknown", "build": .version(build),
                "from": .time(time.start), "to": .time(time.end)
            ]
            happened(what, about: .episode(run?.episode), about + details)
        }
    }

    // MARK: - For JavaScript

    /// See `LogFile`.
    func read() throws -> (log: String, lines: [LogFile.Line]) {
        try queue.sync { try file.read() }
    }

    func stored(log: String, through number: Int) throws {
        try queue.sync { try file.stored(log: log, through: number) }
    }

    /// Calls this soon after lines are written, once for all that come together, but never in the background.
    func whenWritten(_ tell: @escaping @MainActor () -> Void) {
        queue.sync { onLines = tell }
    }

    // MARK: - Everything from here on is only called on `queue`, but `observe`

    private func happened(
        _ what: StaticString, at: Date = Date(), about subject: Subject = .loadedEpisode, _ details: LogDetails = [:],
        changing change: (inout Run) -> Void = { _ in }
    ) {
        let episode: String? = switch subject {
        case .loadedEpisode: episodes.episode(at: at)
        case .episode(let id): id
        }
        file.add("\(what)\(details.text)", episode: EpisodeName.inLog(episode), at: at)
        update(change)
        tellOfLines()
    }

    /// Changes what is kept of this run. The first time that the runs before it can be read, it also says how the last
    /// one ended: at launch, or once the phone is first unlocked.
    private func update(_ change: (inout Run) -> Void) {
        let areFirstRead = runs.readEarlier()
        runs.update(change)
        guard areFirstRead else { return }
        guard let last = runs.earlier?.last else {
            happened("no earlier run is known", about: .episode(nil))
            return
        }
        let ended = last.howItEnded
        happened(ended.what, about: .episode(last.episode), ended.details)
        if last.build != runs.current.build {
            // Installing it may have ended the last run, or come after.
            happened(
                "TinCan's build has changed since the last run", about: .episode(nil),
                ["from": .version(last.build), "to": .version(runs.current.build)]
            )
        }
    }

    private func tellOfLines() {
        guard !willTellOfLines else { return }
        willTellOfLines = true
        DispatchQueue.main.async {
            let tell: (@MainActor () -> Void)? = self.queue.sync {
                self.willTellOfLines = false
                return self.runs.current.isInBackground ? nil : self.onLines
            }
            tell?()
        }
    }

    /// Written before iOS goes on, as it may then suspend the app.
    @MainActor
    private func observe(
        _ name: Notification.Name, _ what: StaticString, _ change: @escaping (inout Run) -> Void = { _ in }
    ) {
        observers.append(
            NotificationCenter.default.addObserver(forName: name, object: nil, queue: nil) { [weak self] _ in
                self?.queue.sync { self?.happened(what, changing: change) }
            }
        )
    }

    /// The file can be written while the phone is locked, and is left out of backups.
    private static func protect(_ file: URL) {
        try? FileManager.default.setAttributes(
            [.protectionKey: FileProtectionType.completeUntilFirstUserAuthentication], ofItemAtPath: file.path
        )
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        var file = file
        try? file.setResourceValues(values)
    }
}
