import Capacitor
import Foundation
import UIKit

/// Gives JavaScript's sign-in code, and nothing else, the item its tokens are kept in, as `src/native/tokens.ts`
/// describes it. Never log a call, its options or its answer.
@objc(TokensPlugin)
public class TokensPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "TokensPlugin"
    public let jsName = "Tokens"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "read", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "write", returnType: CAPPluginReturnPromise)
    ]

    /// Does them one at a time, in the order given, even for a page that has since ended. It may have been in another
    /// window, so this is shared. The keychain can be slow to answer, so it isn't asked on the main queue, nor on
    /// Capacitor's, where it would hold up the player's calls.
    private static let queue = DispatchQueue(label: "com.brandontramos.tincan.tokens")
    // Admission must follow writes on the same serial queue, never blocking the player thread.
    static func storedItem() async throws -> String {
        try await withCheckedThrowingContinuation { continuation in
            queue.async {
                continuation.resume(with: Result {
                    guard let item = try TokenItem(keychain: .phone).read(isUnlocked: false) else {
                        throw LibraryFiles.Conflict.ownership
                    }
                    return item
                })
            }
        }
    }

    private let item = TokenItem(keychain: .phone)
    /// The latest try failed, and that has been logged. Those after it are not, as JavaScript tries again and again.
    private var isFailing = false

    @objc func read(_ call: CAPPluginCall) {
        perform(call, orLog: "keychain not read") { item, isUnlocked in
            guard let text = try item.read(isUnlocked: isUnlocked) else { return ["found": false] }
            return ["found": true, "item": text]
        }
    }

    @objc func write(_ call: CAPPluginCall) {
        guard let text = call.getString("item") else {
            call.reject("No item", "INVALID")
            return
        }
        perform(call, orLog: "keychain not written") { item, _ in
            try item.write(text)
            return [:]
        }
    }

    private func perform(
        _ call: CAPPluginCall, orLog failed: StaticString,
        _ action: @escaping (TokenItem, _ isUnlocked: Bool) throws -> [String: Any]
    ) {
        // UIKit can be asked only on the main queue. Every call goes by it, so they stay in order.
        DispatchQueue.main.async {
            guard LibraryPlugin.acceptsPage(call) else { return call.reject("Replaced", "REPLACED") }
            let isUnlocked = UIApplication.shared.isProtectedDataAvailable
            Self.queue.async {
                do {
                    let answer = try action(self.item, isUnlocked)
                    self.isFailing = false
                    call.resolve(answer)
                } catch {
                    if !self.isFailing {
                        let status = (error as? TokenItem.Refused)?.status ?? errSecInternalError
                        PlaybackLog.shared.record(
                            failed, about: .episode(nil),
                            ["status": .whole(Int(status)), "unlocked": .flag(isUnlocked)]
                        )
                    }
                    self.isFailing = true
                    call.reject("Not done", "KEYCHAIN")
                }
            }
        }
    }
}
