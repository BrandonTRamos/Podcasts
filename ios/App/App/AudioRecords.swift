import UIKit

/// What happened to the app and its audio, written by native code alone, as it
/// happens: one JSON object a line, in a file that iOS does not clear.
///
/// Each record is on the phone's storage before `write` returns, so it survives
/// iOS ending the app. The file can be written while the phone is locked.
final class AudioRecords: @unchecked Sendable {
    static let shared = AudioRecords()

    /// All that can change is used on this queue alone, but `observers`, set once.
    private let queue = DispatchQueue(label: "com.brandontramos.tincan.audio-records")
    private let file = URL.applicationSupportDirectory.appending(path: "audio-records.jsonl")
    /// Tells one run of the app from another.
    private let run = String(UUID().uuidString.prefix(8))
    private var handle: FileHandle?
    private var failures = 0
    private var lastFailure: String?
    private var observers: [NSObjectProtocol] = []

    /// Records this launch, and what becomes of the app from here on. Call it once, as the app launches.
    @MainActor
    func start() {
        let info = Bundle.main.infoDictionary
        write("launch", [
            "build": info?["CFBundleVersion"] as? String ?? "",
            "ios": UIDevice.current.systemVersion,
            "app": UIApplication.shared.applicationState.name,
            "locked": !UIApplication.shared.isProtectedDataAvailable
        ])
        let events: [(Notification.Name, String)] = [
            (UIApplication.didBecomeActiveNotification, "active"),
            (UIApplication.willResignActiveNotification, "inactive"),
            (UIApplication.didEnterBackgroundNotification, "background"),
            (UIApplication.willEnterForegroundNotification, "foreground"),
            // Only on a phone with a passcode. As the owner locks theirs, the
            // first comes before anything else: then inactive, a brief active,
            // inactive again, and background, all within about 0.1 s. The
            // second often comes twice (docs/iphone/native-audio.md).
            (UIApplication.protectedDataWillBecomeUnavailableNotification, "locked"),
            (UIApplication.protectedDataDidBecomeAvailableNotification, "unlocked"),
            (UIApplication.didReceiveMemoryWarningNotification, "memory warning"),
            // Not sent when iOS ends an app that is suspended.
            (UIApplication.willTerminateNotification, "terminate")
        ]
        observers = events.map { name, what in
            NotificationCenter.default.addObserver(forName: name, object: nil, queue: nil) { [weak self] _ in
                self?.write(what)
            }
        }
    }

    func write(_ what: String, at: Date = Date(), _ details: [String: Any] = [:]) {
        var record = details
        record["at"] = Int(at.timeIntervalSince1970 * 1000)
        record["run"] = run
        record["what"] = what
        // Writing an invalid object would end the app.
        if !JSONSerialization.isValidJSONObject(record) {
            record = ["at": record["at"]!, "run": run, "what": what, "error": "The details could not be written"]
        }
        queue.sync {
            do {
                var line = try JSONSerialization.data(withJSONObject: record, options: [.sortedKeys, .withoutEscapingSlashes])
                line.append(0x0A)
                let handle = try openFile()
                try handle.write(contentsOf: line)
                try handle.synchronize()
            } catch {
                failures += 1
                lastFailure = String(describing: error)
                handle = nil
            }
        }
    }

    /// Every record, how many could not be written in this run, and why the last of those could not.
    func read() -> (text: String, failures: Int, lastFailure: String?) {
        queue.sync {
            do {
                // Opened first, so that one that can't be is told from one with nothing in it.
                _ = try openFile()
                return (String(decoding: try Data(contentsOf: file), as: UTF8.self), failures, lastFailure)
            } catch {
                return ("", failures + 1, String(describing: error))
            }
        }
    }

    func clear() throws {
        try queue.sync {
            let handle = try openFile()
            try handle.truncate(atOffset: 0)
            try handle.synchronize()
        }
    }

    private func openFile() throws -> FileHandle {
        if let handle { return handle }
        let files = FileManager.default
        try files.createDirectory(at: .applicationSupportDirectory, withIntermediateDirectories: true)
        let unlocksOnce: [FileAttributeKey: Any] = [
            .protectionKey: FileProtectionType.completeUntilFirstUserAuthentication
        ]
        if !files.fileExists(atPath: file.path) {
            guard files.createFile(atPath: file.path, contents: nil, attributes: unlocksOnce) else {
                throw CocoaError(.fileWriteUnknown)
            }
            var attributes = URLResourceValues()
            attributes.isExcludedFromBackup = true
            var excluded = file
            try excluded.setResourceValues(attributes)
        }
        let opened = try FileHandle(forWritingTo: file)
        try opened.seekToEnd()
        // Ends a line that the last run was stopped in the middle of.
        try opened.write(contentsOf: Data([0x0A]))
        handle = opened
        return opened
    }
}

extension UIApplication.State {
    var name: String {
        switch self {
        case .active: "active"
        case .inactive: "inactive"
        case .background: "background"
        @unknown default: "unknown"
        }
    }
}
