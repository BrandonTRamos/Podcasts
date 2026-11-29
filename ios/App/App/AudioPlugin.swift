import Capacitor
import Foundation

/// Native audio, as `src/native/audio.ts` describes it for JavaScript. It only
/// passes on what is asked and what changes: nothing that must happen while
/// the phone is locked depends on JavaScript.
///
/// This outlasts the page. When iOS ends the web process, Capacitor takes away
/// the listeners and loads the page again, while this and the player carry on.
@objc(AudioPlugin)
public class AudioPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "AudioPlugin"
    public let jsName = "Audio"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "load", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "play", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "pause", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "seek", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "adopt", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setSpeed", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setSkip", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "stop", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setQueue", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "next", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "eventsHandled", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "getState", returnType: CAPPluginReturnPromise)
    ]

    /// Made when first used, as it takes over the lock screen's controls. Use it on the main queue only.
    @MainActor private lazy var player: QueuePlayer = {
        let player = QueuePlayer(log: .shared, changes: .shared, downloads: .shared)
        player.onChange = { [weak self] in
            guard let self else { return }
            self.notifyListeners("state", data: self.state)
        }
        return player
    }()

    /// The last command taken up, whichever page gave it.
    @MainActor private var command: String?

    @MainActor private var state: [String: Any] {
        var state = player.state
        if let command { state["command"] = command }
        return state
    }

    @objc func load(_ call: CAPPluginCall) {
        let copy = Self.copy(call.getString("localCopy"))
        guard let item = call.getObject("episode").flatMap({ Self.item($0, copy: copy) }),
              let position = call.getDouble("position") else {
            call.reject("Loading needs a position, and an episode with an id, a podcastId, a title and an enclosureUrl")
            return
        }
        let play = call.getBool("play") ?? false
        perform(call) { $0.load(item, at: position, play: play) }
    }

    /// Nil if it lacks something. One whose address is not valid is loaded all the same, and fails as any file that
    /// can't be reached does.
    private static func item(_ episode: JSObject, copy: URL?) -> QueuePlayer.Item? {
        guard let id = episode["id"] as? String, let podcastId = episode["podcastId"] as? String,
              let title = episode["title"] as? String, let address = episode["enclosureUrl"] as? String else {
            return nil
        }
        return QueuePlayer.Item(
            id: id, podcastId: podcastId, url: URL(string: address), copy: copy, title: title,
            episode: episode
        )
    }

    @objc func setQueue(_ call: CAPPluginCall) {
        guard let queue = call.getArray("queue", JSObject.self), let known = call.getArray("known", String.self) else {
            call.reject("No queue, or no IDs of the events that it takes account of")
            return
        }
        let entries = queue.compactMap { entry -> UpcomingQueue<QueuePlayer.Item>.Entry? in
            let copy = Self.copy(entry["localCopy"] as? String)
            guard let episode = entry["episode"] as? JSObject, let item = Self.item(episode, copy: copy),
                  let position = entry["position"] as? Double else { return nil }
            return UpcomingQueue.Entry(item: item, position: position)
        }
        // Not with one left out: the one after it would play in its place.
        guard entries.count == queue.count else {
            call.reject("Each in the queue needs what loading one does")
            return
        }
        perform(call) { $0.setQueue(entries, known: Set(known)) }
    }

    @objc func next(_ call: CAPPluginCall) {
        perform(call) { $0.next(by: "app") }
    }

    @objc func eventsHandled(_ call: CAPPluginCall) {
        let ids = call.getArray("ids", String.self)
        perform(call) { $0.eventsHandled(ids.map { Set($0) }) }
    }

    @objc func play(_ call: CAPPluginCall) {
        let copy = Self.copy(call.getString("localCopy"))
        perform(call) {
            $0.setCopy(copy)
            $0.play(by: "app")
        }
    }

    @objc func pause(_ call: CAPPluginCall) {
        perform(call) { $0.pause(by: "app") }
    }

    @objc func seek(_ call: CAPPluginCall) {
        guard let position = call.getDouble("position") else {
            call.reject("No position")
            return
        }
        perform(call) { $0.seek(to: position) }
    }

    @objc func adopt(_ call: CAPPluginCall) {
        guard let position = call.getDouble("position") else {
            call.reject("No position")
            return
        }
        perform(call) { $0.adopt(position) }
    }

    @objc func setSpeed(_ call: CAPPluginCall) {
        guard let speed = call.getDouble("speed") else {
            call.reject("No speed")
            return
        }
        perform(call) { $0.setSpeed(Float(speed)) }
    }

    @objc func setSkip(_ call: CAPPluginCall) {
        guard let back = call.getDouble("back"), let forward = call.getDouble("forward") else {
            call.reject("Skipping needs how many seconds to go back, and forward")
            return
        }
        perform(call) { $0.setSkips(back: back, forward: forward) }
    }

    @objc func stop(_ call: CAPPluginCall) {
        perform(call) { $0.stop() }
    }

    @objc func getState(_ call: CAPPluginCall) {
        DispatchQueue.main.async { call.resolve(self.state) }
    }

    /// Where JavaScript says that the episode's stored copy is.
    private static func copy(_ address: String?) -> URL? {
        address.flatMap { URL(string: $0) }.flatMap { $0.isFileURL ? $0 : nil }
    }

    /// Does the command on the main queue, then answers with the state. Capacitor
    /// calls this on one queue, so commands are done in the order given.
    private func perform(_ call: CAPPluginCall, _ action: @escaping @MainActor (QueuePlayer) -> Void) {
        let command = call.getString("command")
        DispatchQueue.main.async {
            self.command = command
            action(self.player)
            call.resolve(self.state)
        }
    }
}
