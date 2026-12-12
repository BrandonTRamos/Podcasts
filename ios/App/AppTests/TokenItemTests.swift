import Security
import XCTest

final class TokenItemTests: XCTestCase {
    private var stored: [String: Any]?
    private var calls: [String] = []
    private var identities: [[String: Any]] = []
    /// What the next call of each kind answers, in place of doing it.
    private var refusals: [String: [OSStatus]] = [:]

    /// A keychain with room for one item, which is found only by what it was added with.
    private var item: TokenItem {
        TokenItem(keychain: Keychain(
            read: { query in
                if let status = self.refusal("read", query) { return (status, nil) }
                guard let stored = self.stored else { return (errSecItemNotFound, nil) }
                return (errSecSuccess, stored[kSecValueData as String] as? Data)
            },
            update: { query, value in
                if let status = self.refusal("update", query) { return status }
                guard let stored = self.stored else { return errSecItemNotFound }
                self.stored = stored.merging(value) { $1 }
                return errSecSuccess
            },
            add: { value in
                if let status = self.refusal("add", value) { return status }
                guard self.stored == nil else { return errSecDuplicateItem }
                self.stored = value
                return errSecSuccess
            }
        ))
    }

    private func refusal(_ call: String, _ query: [String: Any]) -> OSStatus? {
        calls.append(call)
        identities.append(query)
        guard var next = refusals[call], !next.isEmpty else { return nil }
        let status = next.removeFirst()
        refusals[call] = next
        return status == errSecSuccess ? nil : status
    }

    private func assertRefused(
        _ status: OSStatus, line: UInt = #line, _ action: () throws -> Void
    ) {
        XCTAssertThrowsError(try action(), line: line) { error in
            XCTAssertEqual((error as? TokenItem.Refused)?.status, status, line: line)
        }
    }

    func testGivesBackWhatWasWritten() throws {
        try item.write("the first, with “quotes” and 🎧")
        XCTAssertEqual(try item.read(isUnlocked: true), "the first, with “quotes” and 🎧")

        try item.write("the second")
        XCTAssertEqual(try item.read(isUnlocked: true), "the second")
        XCTAssertEqual(try item.read(isUnlocked: false), "the second")
    }

    func testThereIsNoneOnlyIfTheKeychainSaysSoWithThePhoneUnlocked() throws {
        XCTAssertNil(try item.read(isUnlocked: true))
        assertRefused(errSecItemNotFound) { _ = try item.read(isUnlocked: false) }
    }

    func testAFailureIsNeverThereBeingNone() {
        for status in [errSecInteractionNotAllowed, errSecNotAvailable, errSecAuthFailed, errSecMissingEntitlement] {
            refusals["read"] = [status]
            assertRefused(status) { _ = try item.read(isUnlocked: true) }
        }
    }

    func testWhatIsNotTextCantBeRead() {
        stored = [kSecValueData as String: Data([0xff, 0xfe, 0xff])]
        assertRefused(errSecDecode) { _ = try item.read(isUnlocked: true) }

        stored = [:]
        assertRefused(errSecDecode) { _ = try item.read(isUnlocked: true) }
    }

    func testOneThatCantBeReplacedStays() throws {
        try item.write("the first")
        refusals["update"] = [errSecInteractionNotAllowed]
        calls = []

        assertRefused(errSecInteractionNotAllowed) { try item.write("the second") }

        XCTAssertEqual(calls, ["update"])
        XCTAssertEqual(try item.read(isUnlocked: true), "the first")
    }

    func testOneThatCantBeAddedIsRefused() {
        refusals["add"] = [errSecInteractionNotAllowed]
        assertRefused(errSecInteractionNotAllowed) { try item.write("the first") }
        XCTAssertNil(stored)
    }

    func testOneFoundOnlyWhenAddingIsReplaced() throws {
        try item.write("the first")
        refusals["update"] = [errSecItemNotFound]
        calls = []

        try item.write("the second")

        XCTAssertEqual(calls, ["update", "add", "update"])
        XCTAssertEqual(try item.read(isUnlocked: true), "the second")
    }

    func testBooksUseASeparateDeviceOnlyAfterFirstUnlockItem() throws {
        let books = TokenItem(keychain: item.keychain, service: .audiobookshelf)
        try books.write("synthetic")
        XCTAssertEqual(stored?[kSecAttrService as String] as? String, "com.brandontramos.tincan.audiobookshelf")
        XCTAssertEqual(stored?[kSecAttrAccessible as String] as? String,
                       kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly as String)
        XCTAssertEqual(stored?[kSecAttrSynchronizable as String] as? Bool, false)
        XCTAssertEqual(try books.read(isUnlocked: false), "synthetic")
        try books.write("")
        XCTAssertEqual(try books.read(isUnlocked: true), "")
    }

    func testEachWriteKeepsItOnThisPhoneAndReadableOnceItHasBeenUnlocked() throws {
        let accessible = kSecAttrAccessible as String
        let wanted = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly as String

        try item.write("the first")
        XCTAssertEqual(stored?[accessible] as? String, wanted)

        stored?[accessible] = kSecAttrAccessibleWhenUnlocked as String
        try item.write("the second")
        XCTAssertEqual(stored?[accessible] as? String, wanted)
    }

    /// The names are written out, as an item under any others wouldn't be found after an update of the app.
    func testEveryCallIsForTheSameItemInTheAppsOwnKeychain() throws {
        try item.write("the first")
        try item.write("the second")
        _ = try item.read(isUnlocked: true)

        XCTAssertEqual(calls, ["update", "add", "update", "read"])
        for identity in identities {
            XCTAssertEqual(identity[kSecClass as String] as? String, kSecClassGenericPassword as String)
            XCTAssertEqual(identity[kSecAttrService as String] as? String, "com.brandontramos.tincan.sign-in")
            XCTAssertEqual(identity[kSecAttrAccount as String] as? String, "tokens")
            XCTAssertEqual(identity[kSecAttrSynchronizable as String] as? Bool, false)
            XCTAssertNil(identity[kSecAttrAccessGroup as String])
        }
    }
}
