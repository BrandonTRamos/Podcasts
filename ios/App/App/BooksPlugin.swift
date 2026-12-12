import Capacitor
import Foundation
import UIKit

/// No login parameters, tokens or remote URLs on the JavaScript side of this interface.
@objc(BooksPlugin)
public class BooksPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "BooksPlugin"
    public let jsName = "Books"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "current", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "connect", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "refresh", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "cover", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "disconnect", returnType: CAPPluginReturnPromise)
    ]

    static let books: Audiobookshelf = {
        let item = TokenItem(keychain: .phone, service: .audiobookshelf)
        let folder = URL.cachesDirectory.appendingPathComponent("Audiobookshelf", isDirectory: true)
        return Audiobookshelf(folder: folder, read: {
            // The books actor does its file and keychain work off the main actor.
            let unlocked = DispatchQueue.main.sync { UIApplication.shared.isProtectedDataAvailable }
            return try item.read(isUnlocked: unlocked)
        }, write: { try item.write($0) })
    }()

    @objc func current(_ call: CAPPluginCall) {
        Task { call.resolve(with: await Self.books.current()) }
    }

    @objc func refresh(_ call: CAPPluginCall) {
        Task { call.resolve(with: await Self.books.refresh()) }
    }

    @objc func disconnect(_ call: CAPPluginCall) {
        Task {
            do {
                await AudioPlugin.stopBook()
                try await Self.books.disconnect()
                call.resolve(with: BookShelf())
            } catch { call.reject("Could not clear books", "STORAGE") }
        }
    }

    @objc func cover(_ call: CAPPluginCall) {
        guard let id = call.getString("id") else { return call.reject("Missing book", "INVALID") }
        Task {
            guard let data = await Self.books.cover(id: id) else { return call.resolve([:]) }
            call.resolve(["image": "data:image/jpeg;base64," + data.base64EncodedString()])
        }
    }

    @objc func connect(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            guard let host = self.bridge?.viewController, host.presentedViewController == nil else {
                return call.reject("Cannot present sign-in", "UNAVAILABLE")
            }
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
            alert.addAction(UIAlertAction(title: "Cancel", style: .cancel) { _ in self.current(call) })
            alert.addAction(UIAlertAction(title: "Sign in", style: .default) { [weak alert] _ in
                guard let fields = alert?.textFields else { return call.reject("Sign-in ended", "CANCELLED") }
                let address = fields[0].text ?? ""
                let username = fields[1].text ?? ""
                let password = fields[2].text ?? ""
                fields.forEach { $0.text = nil }
                Task {
                    let shelf = await Self.books.connect(address: address, username: username, password: password) { libraries in
                        await self.choose(libraries)
                    }
                    call.resolve(with: shelf)
                }
            })
            host.present(alert, animated: true)
        }
    }

    @MainActor private func choose(_ libraries: [BookLibrary]) async -> BookLibrary? {
        guard let host = bridge?.viewController, host.viewIfLoaded?.window != nil else { return nil }
        return await withCheckedContinuation { reply in
            let picker = UIAlertController(title: "Choose a book library", message: nil, preferredStyle: .alert)
            for library in libraries {
                picker.addAction(UIAlertAction(title: library.name, style: .default) { _ in reply.resume(returning: library) })
            }
            picker.addAction(UIAlertAction(title: "Cancel", style: .cancel) { _ in reply.resume(returning: nil) })
            // A fast server may answer while the credential prompt is still dismissing.
            let show = {
                guard host.presentedViewController == nil else { return reply.resume(returning: nil) }
                host.present(picker, animated: true)
            }
            if let transition = host.presentedViewController?.transitionCoordinator,
               transition.animate(alongsideTransition: nil, completion: { _ in show() }) { return }
            show()
        }
    }
}
