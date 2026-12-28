import Capacitor
import Foundation
import UIKit

/// No login parameters, tokens or remote URLs on the JavaScript side of this interface.
@objc(BooksPlugin)
public class BooksPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "BooksPlugin"
    public let jsName = "Books"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "join", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "bindAccount", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "current", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "connect", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "refresh", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "downloads", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "download", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "removeDownload", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "cover", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "disconnect", returnType: CAPPluginReturnPromise)
    ]

    static let books: Audiobookshelf = {
        func item(_ owner: String) -> TokenItem {
            TokenItem(keychain: .phone, service: .audiobookshelf, account: "listener:" + owner)
        }
        return Audiobookshelf(folder: { owner in
            let key = listenerPathComponent(owner)
            return URL.cachesDirectory.appendingPathComponent("Audiobookshelf-" + key, isDirectory: true)
        }, read: { owner in
            // The books actor does its file and keychain work off the main actor.
            let unlocked = DispatchQueue.main.sync { UIApplication.shared.isProtectedDataAvailable }
            return try item(owner).read(isUnlocked: unlocked)
        }, write: { try item($0).write($1) }, onExpiry: {
            DispatchQueue.main.async {
                guard UIApplication.shared.applicationState != .background else { return }
                BooksPlugin.active?.notifyListeners("expired", data: [:])
            }
        }, onReplacement: {
            DispatchQueue.main.async { AudioPlugin.stopBook() }
        }, downloads: Downloader.books)
    }()

    @MainActor private static let commands = BookCommands(books)
    @MainActor private static weak var active: BooksPlugin?
    @MainActor private var signIn: Task<Void, Never>?
    @MainActor private var attempt = UUID()
    @MainActor private var cancelPrompt: (() -> Void)?

    override public func load() {
        DispatchQueue.main.async {
            Self.active?.cancelSignIn()
            Self.active = self
        }
    }

    @MainActor private func cancelSignIn() {
        signIn?.cancel()
        signIn = nil
        cancelPrompt?()
        cancelPrompt = nil
        attempt = UUID()
    }

    private func accept(_ call: CAPPluginCall, _ action: @escaping @MainActor () -> Void) {
        DispatchQueue.main.async {
            guard Self.active === self else { return call.reject("A newer window has the shelf", "REPLACED") }
            action()
        }
    }

    // Web process replacement can reuse the same plugin and window.
    @objc func join(_ call: CAPPluginCall) {
        accept(call) {
            self.cancelSignIn()
            call.resolve()
        }
    }

    @objc func bindAccount(_ call: CAPPluginCall) {
        let owner = call.getString("owner")
        let clearing = call.getString("clearing")
        let adoptLegacy = call.getBool("adoptLegacy") ?? false
        accept(call) {
            self.cancelSignIn()
            Self.commands.submit { books in
                books.bindAccount(owner)
                do {
                    if let clearing { try books.clearAccount(clearing) }
                    if adoptLegacy {
                        let item = TokenItem(keychain: .phone, service: .audiobookshelf)
                        try books.adoptLegacy(folder: URL.cachesDirectory.appendingPathComponent("Audiobookshelf"), read: {
                            let unlocked = DispatchQueue.main.sync { UIApplication.shared.isProtectedDataAvailable }
                            return try item.read(isUnlocked: unlocked)
                        }, clear: { try item.write("") })
                    }
                    call.resolve()
                } catch { call.reject("Could not clear books", "STORAGE") }
            }
        }
    }

    @objc func current(_ call: CAPPluginCall) {
        accept(call) {
            Self.commands.submit { books in call.resolve(with: books.current()) }
        }
    }

    @objc func refresh(_ call: CAPPluginCall) {
        accept(call) {
            Self.commands.submit { books in call.resolve(with: await books.refresh()) }
        }
    }

    @objc func disconnect(_ call: CAPPluginCall) {
        accept(call) {
            self.cancelSignIn()
            AudioPlugin.stopBook()
            Self.commands.submit { books in
                do {
                    try books.disconnect()
                    call.resolve(with: BookShelf())
                } catch { call.reject("Could not clear books", "STORAGE") }
            }
        }
    }

    @MainActor static func downloadsChanged(progressOnly: Bool) {
        guard UIApplication.shared.applicationState != .background else { return }
        active?.notifyListeners("downloadsChanged", data: ["progressOnly": progressOnly])
    }

    @objc func downloads(_ call: CAPPluginCall) {
        struct Snapshot: Encodable { let downloads: [BookDownloadState] }
        struct Progress: Encodable { let progress: [BookTransferProgress] }
        let progressOnly = call.getBool("progressOnly") == true
        accept(call) {
            Self.commands.submit { books in
                do {
                    if progressOnly { call.resolve(with: Progress(progress: try books.downloadProgress())) }
                    else { call.resolve(with: Snapshot(downloads: try books.downloadStates())) }
                } catch { call.reject("Cannot read downloads", "STORAGE") }
            }
        }
    }

    @objc func download(_ call: CAPPluginCall) {
        guard let id = call.getString("id") else { return call.reject("Missing book", "INVALID") }
        accept(call) {
            Self.commands.submit { books in
                do {
                    try await books.download(id: id)
                    call.resolve()
                } catch { call.reject("Cannot download book", DownloadAccess.refusal(error)) }
            }
        }
    }

    @objc func removeDownload(_ call: CAPPluginCall) {
        guard let id = call.getString("id") else { return call.reject("Missing book", "INVALID") }
        accept(call) {
            Self.commands.submit { books in
                do {
                    try books.removeDownload(id: id)
                    call.resolve()
                } catch { call.reject("Cannot remove download", "STORAGE") }
            }
        }
    }

    @objc func cover(_ call: CAPPluginCall) {
        guard let id = call.getString("id") else { return call.reject("Missing book", "INVALID") }
        accept(call) {
            Self.commands.submit { books in
                guard let data = await books.cover(id: id) else { return call.resolve([:]) }
                call.resolve(["image": "data:image/jpeg;base64," + data.base64EncodedString()])
            }
        }
    }

    @objc func connect(_ call: CAPPluginCall) {
        accept(call) {
            guard let host = self.bridge?.viewController, host.presentedViewController == nil else {
                return call.reject("Cannot present sign-in", "UNAVAILABLE")
            }
            self.cancelSignIn()
            let attempt = self.attempt
            let alert = UIAlertController(title: "Connect Audiobookshelf", message: "Use your listener account.", preferredStyle: .alert)
            alert.addTextField { field in
                field.placeholder = "https://books.example.com"
                field.keyboardType = .URL
                field.autocapitalizationType = .none
                field.autocorrectionType = .no
            }
            alert.addTextField { field in
                field.placeholder = "Username"
                field.textContentType = .username
                field.autocapitalizationType = .none
                field.autocorrectionType = .no
            }
            alert.addTextField { field in
                field.placeholder = "Password"
                field.isSecureTextEntry = true
                field.textContentType = .password
            }
            self.cancelPrompt = { [weak alert] in
                alert?.dismiss(animated: false)
                call.reject("Sign-in ended", "CANCELLED")
            }
            alert.addAction(UIAlertAction(title: "Cancel", style: .cancel) { _ in
                guard self.attempt == attempt else { return }
                self.cancelPrompt = nil
                self.current(call)
            })
            alert.addAction(UIAlertAction(title: "Sign in", style: .default) { [weak alert] _ in
                guard self.attempt == attempt else { return }
                guard let fields = alert?.textFields else { return call.reject("Sign-in ended", "CANCELLED") }
                self.cancelPrompt = nil
                let address = fields[0].text ?? ""
                let username = fields[1].text ?? ""
                let password = fields[2].text ?? ""
                fields.forEach { $0.text = nil }
                self.signIn = Self.commands.submit { books in
                    let shelf = await books.connect(address: address, username: username, password: password) { libraries in
                        await self.choose(libraries)
                    }
                    call.resolve(with: shelf)
                }
            })
            host.present(alert, animated: true)
        }
    }

    @MainActor private func choose(_ libraries: [BookLibrary]) async -> BookLibrary? {
        guard !Task.isCancelled, Self.active === self, let host = bridge?.viewController, host.viewIfLoaded?.window != nil else { return nil }
        let attempt = self.attempt
        return await withCheckedContinuation { reply in
            let picker = UIAlertController(title: "Choose a book library", message: nil, preferredStyle: .alert)
            let finish: @MainActor (BookLibrary?) -> Void = { library in
                guard self.attempt == attempt, self.cancelPrompt != nil else { return }
                self.cancelPrompt = nil
                reply.resume(returning: library)
            }
            self.cancelPrompt = { [weak picker] in
                picker?.dismiss(animated: false)
                finish(nil)
            }
            for library in libraries {
                picker.addAction(UIAlertAction(title: library.name, style: .default) { _ in finish(library) })
            }
            picker.addAction(UIAlertAction(title: "Cancel", style: .cancel) { _ in finish(nil) })
            // A fast server may answer while the credential prompt is still dismissing.
            let show: @MainActor () -> Void = {
                guard self.attempt == attempt, self.cancelPrompt != nil else { return }
                guard host.presentedViewController == nil else { return finish(nil) }
                host.present(picker, animated: true)
            }
            if let transition = host.presentedViewController?.transitionCoordinator,
               transition.animate(alongsideTransition: nil, completion: { _ in show() }) { return }
            show()
        }
    }
}
