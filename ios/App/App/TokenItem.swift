import Foundation
import Security

/// The keychain calls that `TokenItem` makes. The unit tests answer them in its place, as they can't use a phone's.
struct Keychain {
    var read: ([String: Any]) -> (status: OSStatus, data: Data?)
    var update: ([String: Any], [String: Any]) -> OSStatus
    var add: ([String: Any]) -> OSStatus

    static let phone = Keychain(
        read: { query in
            var found: CFTypeRef?
            let status = SecItemCopyMatching(query as CFDictionary, &found)
            return (status, found as? Data)
        },
        update: { SecItemUpdate($0 as CFDictionary, $1 as CFDictionary) },
        add: { SecItemAdd($0 as CFDictionary, nil) }
    )
}

/// The one keychain item that holds the sign-in tokens, as text that only JavaScript understands
/// (`src/iphoneSession.ts`). One item, so that one write changes them all. What it holds must never be logged.
struct TokenItem {
    /// The keychain's own status for why it didn't do it. There is nothing else here, so an error can't hold a token.
    struct Refused: Error {
        let status: OSStatus
    }

    /// What makes it the one item. **If any of this changes, the listener is signed out.** It gives no access group, so
    /// it is in the app's own, which needs no entitlement. It isn't sent to iCloud.
    private static let identity: [String: Any] = [
        kSecClass as String: kSecClassGenericPassword,
        kSecAttrService as String: "com.brandontramos.tincan.sign-in",
        kSecAttrAccount as String: "tokens",
        kSecAttrSynchronizable as String: false
    ]

    let keychain: Keychain

    /// What it holds, or nil if there is none. Throws if that can't be told.
    ///
    /// `isUnlocked` is whether iOS says that the phone's protected data can be read. Without it, an answer that there
    /// is none isn't believed. That is only to be safe: nothing here shows that the keychain gives a wrong one.
    func read(isUnlocked: Bool) throws -> String? {
        let query = Self.identity.merging([
            kSecReturnData as String: true,
            kSecMatchLimit as String: kSecMatchLimitOne
        ]) { $1 }
        let (status, data) = keychain.read(query)
        if status == errSecItemNotFound, isUnlocked { return nil }
        guard status == errSecSuccess else { throw Refused(status: status) }
        guard let data, let text = String(data: data, encoding: .utf8) else { throw Refused(status: errSecDecode) }
        return text
    }

    /// Never deletes it to add it again: if the app ended in between, it would be lost.
    func write(_ text: String) throws {
        let value: [String: Any] = [
            kSecValueData as String: Data(text.utf8),
            // Once the phone has been unlocked since it was turned on, it can be read and written, locked or not. It
            // is never moved to another phone.
            kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        ]
        var status = keychain.update(Self.identity, value)
        if status == errSecItemNotFound {
            status = keychain.add(Self.identity.merging(value) { $1 })
            if status == errSecDuplicateItem { status = keychain.update(Self.identity, value) }
        }
        guard status == errSecSuccess else { throw Refused(status: status) }
    }
}
