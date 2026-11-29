import Capacitor
import Foundation

/// The listening changes stored on the phone, as `src/native/changes.ts` describes them for JavaScript. Native code
/// stores them without it (`QueuePlayer`), and removes one only when asked to here.
@objc(ChangesPlugin)
public class ChangesPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "ChangesPlugin"
    public let jsName = "Changes"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "read", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "remove", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "forget", returnType: CAPPluginReturnPromise)
    ]

    @objc func read(_ call: CAPPluginCall) {
        perform(call) { changes in
            var answer: [String: Any] = ["changes": try changes.read()]
            if let problem = changes.takeProblem() { answer["problem"] = problem }
            return answer
        }
    }

    @objc func remove(_ call: CAPPluginCall) {
        guard let ids = call.getArray("ids", String.self) else {
            call.reject("No IDs")
            return
        }
        perform(call) { changes in
            try changes.remove(Set(ids))
            return [:]
        }
    }

    @objc func forget(_ call: CAPPluginCall) {
        let podcastId = call.getString("podcastId")
        perform(call) { changes in
            try changes.forget(podcastId: podcastId)
            return [:]
        }
    }

    /// On the main queue, as `AudioPlugin` does its commands. Capacitor calls both on one queue, so a change that a
    /// command stores is there for any call made here after it.
    private func perform(
        _ call: CAPPluginCall, _ action: @escaping @MainActor (StoredChanges) throws -> [String: Any]
    ) {
        DispatchQueue.main.async {
            do {
                call.resolve(try action(.shared))
            } catch {
                call.reject(Failure(error).summary)
            }
        }
    }
}
