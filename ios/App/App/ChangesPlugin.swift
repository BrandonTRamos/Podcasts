import Capacitor
import Foundation

/// The listening changes stored on the phone, as `src/native/changes.ts` describes them for JavaScript. Native code
/// stores them without it (`QueuePlayer`), and removes one only when asked to here.
@objc(ChangesPlugin)
public class ChangesPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "ChangesPlugin"
    public let jsName = "Changes"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "adoptLegacy", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "read", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "reconcileSequence", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "reconcile", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "remove", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "forget", returnType: CAPPluginReturnPromise)
    ]

    @objc func adoptLegacy(_ call: CAPPluginCall) {
        guard let owner = call.getString("owner"), !owner.isEmpty else {
            return call.reject("Missing listener", "INVALID")
        }
        perform(call) { changes in
            try changes.adoptLegacy(owner: owner)
            return [:]
        }
    }

    @objc func read(_ call: CAPPluginCall) {
        guard let owner = call.getString("owner"), !owner.isEmpty else {
            return call.resolve(["changes": []])
        }
        perform(call) { ["changes": try $0.read(owner: owner)] }
    }

    @objc func reconcileSequence(_ call: CAPPluginCall) {
        guard let owner = call.getString("owner"), !owner.isEmpty,
              let value = call.getObject("state"),
              let data = try? JSONSerialization.data(withJSONObject: value),
              let state = try? JSONDecoder().decode(StoredChanges.SequenceState.self, from: data) else {
            return call.reject("Missing sequence or listener", "INVALID")
        }
        let id = call.getString("answering")
        perform(call) { changes in
            if try changes.reconcileSequence(owner: owner, state: state, answering: id) {
                AudioPlugin.detachSequence(state.podcastId)
            }
            return [:]
        }
    }

    @objc func reconcile(_ call: CAPPluginCall) {
        guard let owner = call.getString("owner"), !owner.isEmpty,
              let values = call.getArray("states", JSObject.self),
              let data = try? JSONSerialization.data(withJSONObject: values),
              let states = try? JSONDecoder().decode([StoredChanges.BookState].self, from: data) else {
            return call.reject("Missing book states or listener", "INVALID")
        }
        let id = call.getString("answering")
        perform(call) { changes in
            let accepted = try changes.reconcile(owner: owner, states: states, answering: id)
            for state in accepted { AudioPlugin.adoptBook(state, owner: owner) }
            return [:]
        }
    }

    @objc func remove(_ call: CAPPluginCall) {
        guard let ids = call.getArray("ids", String.self) else {
            call.reject("No IDs", "INVALID")
            return
        }
        perform(call) { changes in
            try changes.remove(Set(ids))
            return [:]
        }
    }

    @objc func forget(_ call: CAPPluginCall) {
        guard let owner = call.getString("owner"), !owner.isEmpty else {
            return call.reject("Missing listener", "INVALID")
        }
        let podcastId = call.getString("podcastId")
        let includeBooks = call.getBool("includeBooks") ?? false
        perform(call) { changes in
            try changes.forget(podcastId: podcastId, owner: owner, includeBooks: includeBooks)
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
                // `StoredChanges` has said why, in the playback log.
                call.reject("Not done", "CHANGES_FILE")
            }
        }
    }
}

extension StoredChanges {
    /// Tells the playback log of what goes wrong. Here, as the unit tests compile the rest without the log.
    static let shared = StoredChanges(
        file: .applicationSupportDirectory.appending(path: "listening-changes.jsonl")
    ) { what, failure in
        let details: LogDetails = if let failure { ["error": .failure(failure)] } else { [:] }
        PlaybackLog.shared.record(what, details)
    }
}
