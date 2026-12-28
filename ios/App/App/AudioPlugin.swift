import Capacitor
import Foundation

/// Native audio, as `src/native/audio.ts` describes it for JavaScript. It only
/// passes on what is asked and what changes: nothing that must happen while
/// the phone is locked depends on JavaScript.
///
/// The player outlasts this, as well as the page. When iOS ends the web
/// process, Capacitor takes away the listeners and loads the page again, while
/// this and the player carry on. When iOS takes the window's memory back, this
/// goes too, and the next window has another that joins the same player
/// (`AudioCommands`).
@objc(AudioPlugin)
public class AudioPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "AudioPlugin"
    public let jsName = "Audio"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "setAutomaticAdSkipping", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "configurePrepared", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "bindAccount", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "loadBook", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "load", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "play", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "pause", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "undoSkip", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "seek", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "adopt", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setSpeed", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setSkip", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setAudioEffects", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "stop", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setQueue", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "clearSequence", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "next", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "getState", returnType: CAPPluginReturnPromise)
    ]

    /// The one player there is, for as long as the app runs: whatever becomes of its window, audio plays on, and the
    /// lock screen has one set of controls. It is made when first used, as it takes those over. Use it on the main
    /// queue only.
    @MainActor private static let player: QueuePlayer = {
        let player = QueuePlayer(log: .shared, changes: .shared, downloads: .shared)
        player.onAdSkipped = { skip in
            PlaybackLog.shared.record("ad skipped", about: .episode(skip.episode.id),
                                      ["start": .number(skip.interval.start), "end": .number(skip.interval.end)])
        }
        player.onChange = { AudioPlugin.commands.plugin?.tellOfChange() }
        return player
    }()

    /// Outlasts this as the player does, so that the next page is told of the last command too.
    @MainActor private static var commands = AudioCommands<AudioPlugin>()

    @MainActor private static var state: [String: Any] {
        var state = player.state
        if let command = commands.last { state["command"] = command }
        return state
    }

    /// Capacitor calls this as the window is made, before its page loads.
    override public func load() {
        // Every call from the page also goes by the main queue, so this comes first.
        DispatchQueue.main.async {
            AudioPlugin.commands.connect(self)
            Downloader.shared.downloadGrant = { request in
                guard request.owner == StoredChanges.shared.episodeOwner else { return nil }
                return await request.resolve(using: AudioPlugin.player.prepared)
            }
        }
    }

    @MainActor private var lastMediaKey: String?

    @MainActor private func tellOfChange() {
        var event = AudioPlugin.player.report(knownMedia: lastMediaKey)
        lastMediaKey = event["mediaKey"] as? String
        if let command = AudioPlugin.commands.last { event["command"] = command }
        notifyListeners("state", data: event)
    }

    /// The page may not yet know what is playing when it disconnects the shelf.
    @MainActor static func stopBook() {
        if player.bookId != nil { player.stop() }
    }

    @MainActor static func detachSequence(_ podcastId: String) {
        player.detachSequence(podcastId)
    }

    @MainActor static func adoptBook(_ state: StoredChanges.BookState, owner: String) {
        player.adoptBook(state, owner: owner)
    }

    /// Stop and checkpoint under the outgoing identity before accepting any other queue.
    @objc func bindAccount(_ call: CAPPluginCall) {
        let owner = call.getString("owner")
        perform("bindAccount", call) { player in
            let changes = StoredChanges.shared
            if owner == nil || changes.episodeOwner != owner {
                player.prepared.lookup = nil
                player.stop()
                player.setAutomaticAdSkipping(false)
                player.setQueue([], known: [])
                player.lockScreen.resetControls()
                changes.episodeOwner = owner
            }
        }
    }

    /// Configuration is outside the transport watermark, but still belongs to one page and account.
    private func configure(_ call: CAPPluginCall, apply: @escaping @MainActor (String) -> Void) {
        let owner = call.getString("owner")
        DispatchQueue.main.async {
            switch AudioPlugin.commands.configuration(from: self, owner: owner, active: StoredChanges.shared.episodeOwner) {
            case .apply(let listener): apply(listener)
            case .reject(let message, let code): call.reject(message, code)
            }
        }
    }

    @objc func setAutomaticAdSkipping(_ call: CAPPluginCall) {
        let enabled = call.getBool("enabled")
        configure(call) { _ in
            guard let enabled else { return call.reject("Missing preference", "INVALID") }
            AudioPlugin.player.setAutomaticAdSkipping(enabled)
            call.resolve()
        }
    }

    @objc func configurePrepared(_ call: CAPPluginCall) {
        let address = call.getString("endpoint")
        let token = call.getString("token")
        configure(call) { owner in
            let access = AudioPlugin.player.prepared
            if address == nil && token == nil {
                access.lookup = nil
                AudioPlugin.player.setAutomaticAdSkipping(false)
            } else {
                guard let address, let endpoint = URL(string: address), endpoint.scheme == "https",
                      endpoint.host != nil, let token, !token.isEmpty else {
                    return call.reject("Invalid prepared access", "INVALID")
                }
                access.configure(endpoint: endpoint, token: token, owner: owner, readSession: TokensPlugin.readForPlayback)
                guard access.lookup != nil else { return call.reject("Invalid session", "INVALID") }
            }
            call.resolve()
        }
    }

    @objc func loadBook(_ call: CAPPluginCall) {
        guard let owner = call.getString("owner"), !owner.isEmpty,
              let value = call.getObject("book"), let speed = call.getDouble("speed"),
              let data = try? JSONSerialization.data(withJSONObject: value),
              let book = try? JSONDecoder().decode(CatalogBook.self, from: data) else {
            return call.reject("Missing book, owner or speed", "INVALID")
        }
        perform("loadBook", call) { player in
            guard StoredChanges.shared.episodeOwner == owner else { return }
            player.loadBook(book, owner: owner, speed: Float(speed))
        }
    }

    @objc func load(_ call: CAPPluginCall) {
        guard let item = call.getObject("episode").flatMap({ Self.item($0) }),
              let position = call.getDouble("position") else {
            call.reject(
                "Loading needs a position, and an episode with an id, a podcastId, a title and an enclosureUrl",
                "INVALID"
            )
            return
        }
        let play = call.getBool("play") ?? false
        // Only an explicit list opts into sequential playback. Never drop a malformed
        // successor and silently play the one after it.
        var following: [QueuePlayer.Item]?
        if call.options["following"] != nil {
            guard let values = call.getArray("following", JSObject.self) else {
                return call.reject("Invalid episode order", "INVALID")
            }
            let items = values.compactMap { Self.item($0) }
            guard items.count == values.count, items.allSatisfy({ $0.podcastId == item.podcastId }) else {
                return call.reject("Invalid episode in order", "INVALID")
            }
            following = items
        }
        let caughtUp = call.getBool("caughtUp") ?? false
        let selection = call.getInt("expectedSelection")
        let manualSeek = call.getBool("manualSeek") == true
        let publisher = call.getBool("publisher") == true
        perform("load", call) {
            $0.load(item, at: position, play: play, following: following, caughtUp: caughtUp,
                    expectedSelection: selection, manualSeek: manualSeek, publisher: publisher)
        }
    }

    /// Nil if it lacks something. One whose address is not valid is loaded all the same, and fails as any file that
    /// can't be reached does.
    private static func item(_ episode: JSObject) -> QueuePlayer.Item? {
        guard let id = episode["id"] as? String, let podcastId = episode["podcastId"] as? String,
              let title = episode["title"] as? String, let address = episode["enclosureUrl"] as? String else {
            return nil
        }
        let stream = URL(string: address).flatMap { $0.scheme?.lowercased() == "https" ? $0 : nil }
        return QueuePlayer.Item(
            id: id, podcastId: podcastId, url: stream, title: title,
            episode: episode
        )
    }

    @objc func setQueue(_ call: CAPPluginCall) {
        guard let queue = call.getArray("queue", JSObject.self), let known = call.getArray("known", String.self) else {
            call.reject("No queue, or no IDs of the stored changes that it takes account of", "INVALID")
            return
        }
        let entries = queue.compactMap { entry -> UpcomingQueue<QueuePlayer.Item>.Entry? in
            guard let episode = entry["episode"] as? JSObject, let item = Self.item(episode),
                  let position = entry["position"] as? Double else { return nil }
            return UpcomingQueue.Entry(item: item, position: position)
        }
        // Not with one left out: the one after it would play in its place.
        guard entries.count == queue.count else {
            call.reject("Each in the queue needs what loading one does", "INVALID")
            return
        }
        perform("setQueue", call) { $0.setQueue(entries, known: Set(known)) }
    }

    @objc func clearSequence(_ call: CAPPluginCall) {
        guard let owner = call.getString("owner"), !owner.isEmpty,
              let podcastId = call.getString("podcastId"), !podcastId.isEmpty else {
            return call.reject("Missing owner or podcast", "INVALID")
        }
        perform("clearSequence", call) { player in
            guard StoredChanges.shared.episodeOwner == owner else { return }
            player.clearSequence(podcastId)
        }
    }

    @objc func next(_ call: CAPPluginCall) {
        performForEpisode("next", call) { $0.next(by: "app") }
    }

    @objc func play(_ call: CAPPluginCall) {
        if call.getBool("publisher") == true {
            performForEpisode("play", call) { $0.playPublisher() }
        } else {
            performForItem("play", call) { $0.play(by: "app") }
        }
    }

    @objc func pause(_ call: CAPPluginCall) {
        // Whatever is loaded, even if the player has just moved on to it: the listener wants silence.
        perform("pause", call) { $0.pause(by: "app") }
    }

    @objc func undoSkip(_ call: CAPPluginCall) {
        guard let token = call.getString("token") else { return call.reject("Missing action", "INVALID") }
        perform("undoSkip", call) { $0.undoSkip(token) }
    }

    @objc func seek(_ call: CAPPluginCall) {
        guard let position = call.getDouble("position") else {
            call.reject("No position", "INVALID")
            return
        }
        let relativeSeconds = call.getDouble("relativeSeconds")
        performForItem("seek", call) { $0.seek(to: position, relativeSeconds: relativeSeconds) }
    }

    @objc func adopt(_ call: CAPPluginCall) {
        guard let position = call.getDouble("position") else {
            call.reject("No position", "INVALID")
            return
        }
        performForEpisode("adopt", call) { $0.adopt(position) }
    }

    @objc func setSpeed(_ call: CAPPluginCall) {
        guard let speed = call.getDouble("speed") else {
            call.reject("No speed", "INVALID")
            return
        }
        perform("setSpeed", call) { $0.setSpeed(Float(speed)) }
    }

    @objc func setSkip(_ call: CAPPluginCall) {
        guard let back = call.getDouble("back"), let forward = call.getDouble("forward") else {
            call.reject("Skipping needs how many seconds to go back, and forward", "INVALID")
            return
        }
        perform("setSkip", call) { $0.setSkips(back: back, forward: forward) }
    }

    @objc func setAudioEffects(_ call: CAPPluginCall) {
        guard let voiceBoost = call.getBool("voiceBoost"),
              let smartSpeed = call.getBool("smartSpeed") else {
            call.reject("Audio effects need voiceBoost and smartSpeed booleans", "INVALID")
            return
        }
        perform("setAudioEffects", call) { $0.setAudioEffects(voiceBoost: voiceBoost, smartSpeed: smartSpeed) }
    }

    @objc func stop(_ call: CAPPluginCall) {
        let episodeId = call.getString("episodeId")
        perform("stop", call, for: episodeId, book: call.getString("bookId")) {
            $0.stop(deselect: episodeId != nil)
        }
    }

    @objc func getState(_ call: CAPPluginCall) {
        DispatchQueue.main.async { call.resolve(AudioPlugin.state) }
    }

    private func performForItem(
        _ name: StaticString, _ call: CAPPluginCall, _ action: @escaping @MainActor (QueuePlayer) -> Void
    ) {
        if let book = call.getString("bookId") {
            perform(name, call, book: book, action)
        } else {
            performForEpisode(name, call, action)
        }
    }

    /// Does a command that is for one episode alone, which it has to name.
    private func performForEpisode(
        _ name: StaticString, _ call: CAPPluginCall, _ action: @escaping @MainActor (QueuePlayer) -> Void
    ) {
        guard let episode = call.getString("episodeId") else {
            call.reject("No episodeId", "INVALID")
            return
        }
        perform(name, call, for: episode, action)
    }

    /// Does the command on the main queue, unless it is for an episode that isn't loaded (`AudioCommands`), then
    /// answers with the state. Capacitor calls this on one queue, so commands are done in the order given.
    private func perform(
        _ name: StaticString, _ call: CAPPluginCall, for episode: String? = nil, book: String? = nil,
        _ action: @escaping @MainActor (QueuePlayer) -> Void
    ) {
        let command = call.getString("command")
        DispatchQueue.main.async {
            let player = AudioPlugin.player
            let loaded = book == nil ? player.loadedId : player.bookId
            switch AudioPlugin.commands.take(command, from: self, for: book ?? episode, loaded: loaded) {
            case .act:
                action(player)
            case .passOver:
                PlaybackLog.shared.record(
                    "not done, as another item is loaded", about: .episode(episode), ["command": .word(name)]
                )
            case .refuse:
                call.reject("A newer window has the player", "REPLACED")
                return
            }
            call.resolve(AudioPlugin.state)
        }
    }
}
