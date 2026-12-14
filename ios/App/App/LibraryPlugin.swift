import Capacitor
import Foundation
import WebKit

/// Page admission and all changes of listener are ordered with the player's commands on the main queue.
@objc(LibraryPlugin)
public class LibraryPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "LibraryPlugin"
    public let jsName = "Library"
    public let pluginMethods: [CAPPluginMethod] = ["join", "pending", "open", "lock", "prepare", "close"].map {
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

    @objc func open(_ call: CAPPluginCall) {
        perform(call) {
            guard Self.closing == nil, let owner = call.getString("owner"), !owner.isEmpty,
                  let original = call.getBool("original"), let verified = call.getBool("verified"),
                  let generation = call.getString("generation"), !generation.isEmpty else {
                throw LibraryFiles.Conflict.ownership
            }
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
        }
    }
}
