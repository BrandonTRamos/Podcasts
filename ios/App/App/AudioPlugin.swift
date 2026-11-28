import Capacitor
import Foundation

/// JavaScript's way to the native player. It only passes calls on: nothing
/// that must happen while the phone is locked depends on JavaScript.
@objc(AudioPlugin)
public class AudioPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "AudioPlugin"
    public let jsName = "Audio"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "setQueue", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "play", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "pause", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "seek", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setSpeed", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "getState", returnType: CAPPluginReturnPromise)
    ]

    /// Made when first used, as it takes over the lock screen's controls. Until
    /// then they are the web player's. Use it on the main queue only.
    @MainActor private lazy var player = QueuePlayer(records: .shared)

    @objc func setQueue(_ call: CAPPluginCall) {
        let given = call.getArray("items") ?? []
        let items = given.compactMap { value -> QueuePlayer.Item? in
            guard let item = value as? JSObject,
                  let id = item["id"] as? String, let title = item["title"] as? String,
                  let url = (item["url"] as? String).flatMap({ URL(string: $0) }) else { return nil }
            return QueuePlayer.Item(id: id, url: url, title: title)
        }
        guard items.count == given.count else {
            call.reject("Each item needs an id, a title and a valid url")
            return
        }
        onPlayer(call) { $0.setQueue(items) }
    }

    @objc func play(_ call: CAPPluginCall) {
        onPlayer(call) { $0.play(by: "app") }
    }

    @objc func pause(_ call: CAPPluginCall) {
        onPlayer(call) { $0.pause(by: "app") }
    }

    @objc func seek(_ call: CAPPluginCall) {
        guard let position = call.getDouble("position") else {
            call.reject("No position")
            return
        }
        onPlayer(call) { await $0.seek(to: position) }
    }

    @objc func setSpeed(_ call: CAPPluginCall) {
        guard let speed = call.getFloat("speed") else {
            call.reject("No speed")
            return
        }
        onPlayer(call) { $0.setSpeed(speed) }
    }

    @objc func getState(_ call: CAPPluginCall) {
        onPlayer(call) { _ in }
    }

    /// Does what was asked on the main queue, then answers with the player's state.
    private func onPlayer(_ call: CAPPluginCall, _ action: @escaping @MainActor (QueuePlayer) async -> Void) {
        Task { @MainActor in
            await action(player)
            call.resolve(player.state)
        }
    }
}
