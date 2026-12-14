import Capacitor
import Foundation
import WebKit

/// Page admission and all changes of listener are ordered with the player's commands on the main queue.
@objc(LibraryPlugin)
public class LibraryPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "LibraryPlugin"
    public let jsName = "Library"
    public let pluginMethods: [CAPPluginMethod] = ["join", "pending", "verify", "open", "lock", "prepare", "close"].map {
        CAPPluginMethod(name: $0, returnType: CAPPluginReturnPromise)
    }
    private static let files = LibraryFiles(root: .applicationSupportDirectory)
    @MainActor private static weak var latest: LibraryPlugin?
    @MainActor private static var page: String?
    @MainActor static private(set) var generation: String?
    @MainActor static private(set) var owner: String?
    @MainActor static private(set) var hasBooks = false
    @MainActor private static var clearing = false
    @MainActor private static var closing: String?

    override public func load() {
        DispatchQueue.main.async {
            Self.latest = self
            Self.page = nil
            Self.generation = nil
        }
    }

    @MainActor static func acceptsPage(_ call: CAPPluginCall) -> Bool {
        page != nil && page == call.getString("page")
    }

    @MainActor static func accepts(_ call: CAPPluginCall) -> Bool {
        generation != nil && generation == call.getString("generation")
    }

    @objc func join(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            guard Self.latest === self, let page = call.getString("page"), !page.isEmpty else {
                return call.reject("Page replaced", "REPLACED")
            }
            Self.verifying = nil
            Self.proof = nil
            Self.page = page
            Self.generation = nil
            BooksPlugin.cancelPending()
            call.resolve()
        }
    }

    private func perform(_ call: CAPPluginCall, _ action: @escaping @MainActor () throws -> Void) {
        DispatchQueue.main.async {
            guard Self.latest === self, Self.acceptsPage(call), !Self.clearing else {
                return call.reject("Library unavailable", "REPLACED")
            }
            do { try action() } catch { call.reject("Library unavailable", "STORAGE") }
        }
    }

    @objc func pending(_ call: CAPPluginCall) {
        perform(call) {
            if let owner = try Self.files.pending() ?? Self.closing { call.resolve(["owner": owner]) }
            else { call.resolve([:]) }
        }
    }

    @MainActor private static func lockLibrary() {
        verifying = nil
        proof = nil
        generation = nil
        hasBooks = false
        BooksPlugin.cancelPending()
        AudioPlugin.leaveLibrary()
        Downloader.shared.select(nil, generation: nil)
        PlaybackLog.shared.select(nil)
        owner = nil
    }

    @objc func lock(_ call: CAPPluginCall) {
        perform(call) { Self.lockLibrary(); call.resolve() }
    }

    @objc func prepare(_ call: CAPPluginCall) {
        perform(call) {
            guard let owner = call.getString("owner") else { throw LibraryFiles.Conflict.ownership }
            if Self.owner != owner && Self.closing != owner {
                guard try Self.files.pending() == owner else { throw LibraryFiles.Conflict.ownership }
            }
            // Revoke even if writing the marker fails. A page replacing this one must also retry.
            Self.closing = owner
            Self.lockLibrary()
            try Self.files.prepare(owner)
            call.resolve()
        }
    }

    @objc func close(_ call: CAPPluginCall) {
        perform(call) {
            let owner = call.getString("owner")
            guard Self.closing == nil || Self.closing == owner, try Self.files.pending() == owner else {
                throw LibraryFiles.Conflict.ownership
            }
            Self.lockLibrary()
            try Self.files.revoke()
            if let owner { try StoredChanges.journal(in: Self.files.folder(owner)).forget(podcastId: nil) }
            Self.clearing = true
            BooksPlugin.clearAccess { success in
                guard success else {
                    Self.clearing = false
                    return call.reject("Book access not cleared", "STORAGE")
                }
                // The web view also fetched publisher artwork. Never carry cookies or HTTP cache to another login.
                let types: Set<String> = [WKWebsiteDataTypeDiskCache, WKWebsiteDataTypeMemoryCache, WKWebsiteDataTypeCookies]
                WKWebsiteDataStore.default().removeData(ofTypes: types, modifiedSince: .distantPast) {
                    DispatchQueue.main.async {
                        Self.clearing = false
                        do {
                            try Self.files.finish(owner)
                            Self.closing = nil
                            call.resolve()
                        }
                        catch { call.reject("Library not cleared", "STORAGE") }
                    }
                }
            }
        }
    }

    private struct Credential: Equatable {
        let bearer: String
        let session: String
    }

    private static func credential(_ owner: String, unsaved: String? = nil) async throws -> Credential {
        struct Item: Decodable { let tokens: [String: String]; let owner: String }
        let text: String
        if let unsaved { text = unsaved }
        else { text = try await TokensPlugin.storedItem() }
        let item = try JSONDecoder().decode(Item.self, from: Data(text.utf8))
        let users = item.tokens.filter { $0.key.hasSuffix(".LastAuthUser") }
        guard item.owner == owner, users.count == 1, let (key, name) = users.first else {
            throw LibraryFiles.Conflict.ownership
        }
        let prefix = String(key.dropLast("LastAuthUser".count)) + name
        guard let token = item.tokens[prefix + ".accessToken"],
              let session = item.tokens[prefix + ".refreshToken"], !session.isEmpty else {
            throw LibraryFiles.Conflict.ownership
        }
        // Consistency only. New admission also requires AppSync to authenticate this bearer.
        let parts = token.split(separator: ".")
        guard parts.count == 3 else { throw LibraryFiles.Conflict.ownership }
        var payload = String(parts[1]).replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
        payload += String(repeating: "=", count: (4 - payload.count % 4) % 4)
        guard let bytes = Data(base64Encoded: payload),
              let claims = try JSONSerialization.jsonObject(with: bytes) as? [String: Any],
              claims["sub"] as? String == owner, claims["token_use"] as? String == "access" else {
            throw LibraryFiles.Conflict.ownership
        }
        return Credential(bearer: token, session: session)
    }

    private final class NoRedirect: NSObject, URLSessionTaskDelegate {
        func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                        newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
            completionHandler(nil)
        }
    }

    private static func entitlement(_ token: String) async throws -> Bool {
        guard let file = Bundle.main.url(forResource: "library-endpoint", withExtension: "txt", subdirectory: "public"),
              let url = URL(string: try String(contentsOf: file, encoding: .utf8)), url.scheme == "https",
              url.host?.hasSuffix(".amazonaws.com") == true, url.path == "/graphql" else {
            throw LibraryFiles.Conflict.ownership
        }
        var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 5)
        request.httpMethod = "POST"
        request.setValue(token, forHTTPHeaderField: "Authorization")
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = Data(#"{"query":"query Library { legacyOwner }"}"#.utf8)
        let configuration = URLSessionConfiguration.ephemeral
        configuration.timeoutIntervalForResource = 6
        let session = URLSession(configuration: configuration)
        defer { session.invalidateAndCancel() }
        let (data, response) = try await session.data(for: request, delegate: NoRedirect())
        struct Answer: Decodable {
            struct Result: Decodable { let legacyOwner: Bool }
            let data: Result
            let errors: [String]?
        }
        let result = try JSONDecoder().decode(Answer.self, from: data)
        guard (response as? HTTPURLResponse)?.statusCode == 200, result.errors == nil else {
            throw LibraryFiles.Conflict.ownership
        }
        return result.data.legacyOwner
    }

    @MainActor private static var verifying: UUID?
    @MainActor private static var proof: (generation: String, owner: String, token: Credential, original: Bool)?

    @objc func verify(_ call: CAPPluginCall) {
        perform(call) {
            guard Self.closing == nil, try Self.files.pending() == nil, let owner = call.getString("owner"),
                  let generation = call.getString("generation") else { throw LibraryFiles.Conflict.ownership }
            let unsaved = call.getString("unsaved")
            let attempt = UUID()
            Self.verifying = attempt
            Self.proof = nil
            Task { @MainActor in
                do {
                    let token = try await Self.credential(owner, unsaved: unsaved)
                    guard Self.verifying == attempt, Self.acceptsPage(call), Self.latest === self else {
                        throw LibraryFiles.Conflict.ownership
                    }
                    let original = try await Self.entitlement(token.bearer)
                    let current = try await Self.credential(owner, unsaved: unsaved)
                    guard Self.verifying == attempt, Self.acceptsPage(call), Self.latest === self,
                          current == token else { throw LibraryFiles.Conflict.ownership }
                    try Self.files.confirm(owner, original: original)
                    Self.proof = (generation, owner, token, original)
                    call.resolve(["original": original])
                } catch let error as URLError where [.timedOut, .notConnectedToInternet, .cannotFindHost, .cannotConnectToHost,
                                                      .networkConnectionLost, .dnsLookupFailed].contains(error.code) {
                    call.reject("Library offline", "OFFLINE")
                } catch {
                    if Self.verifying == attempt, Self.acceptsPage(call), Self.latest === self {
                        Self.lockLibrary()
                        try? Self.files.revoke()
                    }
                    call.reject("Library unavailable", "DENIED")
                }
            }
        }
    }

    @objc func open(_ call: CAPPluginCall) {
        perform(call) {
            guard Self.closing == nil, let owner = call.getString("owner"), !owner.isEmpty,
                  let original = call.getBool("original"), let verified = call.getBool("verified"),
                  let generation = call.getString("generation"), !generation.isEmpty else {
                throw LibraryFiles.Conflict.ownership
            }
            let unsaved = call.getString("unsaved")
            let attempt = UUID()
            Self.verifying = attempt
            let proof = Self.proof
            Self.proof = nil
            Task { @MainActor in
                do {
                    let token = try await Self.credential(owner, unsaved: unsaved)
                    // An unsaved bearer still needs AppSync proof. Offline, both the persisted
                    // sign-in and the protected admission must match the in-memory session.
                    if !verified, unsaved != nil {
                        let stored = try await Self.credential(owner)
                        guard stored.session == token.session else { throw LibraryFiles.Conflict.ownership }
                    }
                    guard Self.verifying == attempt, Self.acceptsPage(call), Self.latest === self,
                          Self.closing == nil, !Self.clearing else { throw LibraryFiles.Conflict.ownership }
                    if verified {
                        guard let proof, proof.generation == generation, proof.owner == owner,
                              proof.original == original, proof.token == token else { throw LibraryFiles.Conflict.ownership }
                    }
                    try Self.files.admit(owner, original: original, session: token.session, authenticated: verified)
                    let folder = try Self.files.open(owner, original: original, verified: verified)
                    if Self.owner != owner {
                        if Self.owner != nil { Self.lockLibrary() }
                        PlaybackLog.shared.select(folder)
                        StoredChanges.shared = .journal(in: folder)
                        AudioPlugin.enterLibrary(StoredChanges.shared)
                    }
                    Self.owner = owner
                    Self.hasBooks = original
                    Self.generation = generation
                    Downloader.shared.select(original ? "legacy" : LibraryFiles.key(owner), generation: generation)
                    call.resolve()
                } catch { call.reject("Library unavailable", "DENIED") }
            }
        }
    }
}
