import Capacitor
import Foundation

/// Native downloads, as `src/native/downloads.ts` describes them for JavaScript. `Downloader` does them, and carries
/// on without this, the page or the app's window.
@objc(DownloadsPlugin)
public class DownloadsPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "DownloadsPlugin"
    public let jsName = "Downloads"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "read", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "start", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "remove", returnType: CAPPluginReturnPromise)
    ]

    override public func load() {
        Downloader.shared.whenChanged { [weak self] state in
            guard let generation = LibraryPlugin.generation, state["generation"] as? String == generation else { return }
            self?.notifyListeners("state", data: state)
        }
    }

    @objc func read(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            guard LibraryPlugin.accepts(call) else { return call.reject("Replaced", "REPLACED") }
            Downloader.shared.read(self.answer(call))
        }
    }

    @objc func start(_ call: CAPPluginCall) {
        // Anything but `https` could stop the app: iOS raises an exception for what its background transfers can't do.
        guard let episode = call.getObject("episode"), let id = episode["id"] as? String,
              JSONSerialization.isValidJSONObject(episode),
              let details = try? JSONSerialization.data(withJSONObject: episode),
              let address = call.getString("address").flatMap({ URL(string: $0) }),
              address.scheme?.lowercased() == "https", address.host() != nil else {
            call.reject("Downloading needs an episode with an id, and an https address", "INVALID")
            return
        }
        let artwork = call.getString("artworkUrl").flatMap { URL(string: $0) }
        let wanted = Download.Wanted(episode: id, details: details, address: address, artwork: artwork)
        DispatchQueue.main.async {
            guard LibraryPlugin.accepts(call) else { return call.reject("Replaced", "REPLACED") }
            Downloader.shared.start(wanted, self.answer(call))
        }
    }

    @objc func remove(_ call: CAPPluginCall) {
        guard let episode = call.getString("episodeId") else {
            call.reject("No episodeId", "INVALID")
            return
        }
        DispatchQueue.main.async {
            guard LibraryPlugin.accepts(call) else { return call.reject("Replaced", "REPLACED") }
            Downloader.shared.remove(episode, self.answer(call))
        }
    }

    /// Only a code says why one isn't done: what an error says could hold a path or an address.
    private func answer(_ call: CAPPluginCall) -> Downloader.Answer {
        { result in
            switch result {
            case .success(let state):
                call.resolve(state)
            case .failure(let error):
                call.reject("Not done", Failure(error).isOutOfSpace ? "NO_SPACE" : "UNAVAILABLE")
            }
        }
    }
}
