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
        CAPPluginMethod(name: "endHandled", returnType: CAPPluginReturnPromise),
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
        guard let episode = call.getObject("episode"),
              let id = episode["id"] as? String, let podcastId = episode["podcastId"] as? String,
              let title = episode["title"] as? String,
              let address = episode["enclosureUrl"] as? String, let position = call.getDouble("position") else {
            call.reject("Loading needs a position, and an episode with an id, a podcastId, a title and an enclosureUrl")
            return
        }
        let play = call.getBool("play") ?? false
        // One whose address is not valid is loaded all the same, and fails as any file that can't be reached does.
        let item = QueuePlayer.Item(
            id: id, podcastId: podcastId, url: URL(string: address), copy: copy(in: call), title: title,
            episode: episode
        )
        perform(call) { $0.load(item, at: position, play: play) }
    }

    @objc func play(_ call: CAPPluginCall) {
        let copy = copy(in: call)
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

    @objc func endHandled(_ call: CAPPluginCall) {
        perform(call) { $0.endHandled() }
    }

    @objc func getState(_ call: CAPPluginCall) {
        DispatchQueue.main.async { call.resolve(self.state) }
    }

    /// Where JavaScript says that the episode's stored copy is.
    private func copy(in call: CAPPluginCall) -> URL? {
        call.getString("localCopy").flatMap { URL(string: $0) }.flatMap { $0.isFileURL ? $0 : nil }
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
