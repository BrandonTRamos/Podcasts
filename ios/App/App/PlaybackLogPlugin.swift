import Capacitor
import Foundation

/// Gives JavaScript the native lines of the playback log, as `src/native/log.ts` describes it.
@objc(PlaybackLogPlugin)
public class PlaybackLogPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "PlaybackLogPlugin"
    public let jsName = "PlaybackLog"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "read", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "stored", returnType: CAPPluginReturnPromise)
    ]

    override public func load() {
        PlaybackLog.shared.whenWritten { [weak self] in
            self?.notifyListeners("lines", data: [:])
        }
    }

    @objc func read(_ call: CAPPluginCall) {
        do {
            let (log, lines) = try PlaybackLog.shared.read()
            let given = lines.map { line in
                var given: [String: Any] = ["number": line.number, "at": line.at, "text": line.text]
                if let episode = line.episode { given["episodeId"] = episode }
                return given
            }
            call.resolve(["log": log, "lines": given])
        } catch {
            call.reject("The lines can't be read", "LOG_FILE")
        }
    }

    @objc func stored(_ call: CAPPluginCall) {
        guard let log = call.getString("log"), let number = call.getInt("through") else {
            call.reject("Needs a log, and the number of its last line stored", "INVALID")
            return
        }
        do {
            try PlaybackLog.shared.stored(log: log, through: number)
            call.resolve()
        } catch {
            call.reject("The lines can't be changed", "LOG_FILE")
        }
    }
}
