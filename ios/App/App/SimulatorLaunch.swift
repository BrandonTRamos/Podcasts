// Only in a build for a simulator, for the UI tests (docs/iphone/simulator.md). A build for a phone has none of this
// file, so no signed build can wipe itself: `scripts/iphone/check-app.sh` checks that `SimulatorLaunch.freshStart`'s
// name is not in the app it compiled.
#if targetEnvironment(simulator)
import Foundation
import Security
import WebKit

/// How a UI test started the app: its launch settings, which a flow puts in the app's environment (`Screen.launch`).
enum SimulatorLaunch {
    /// "yes" to delete everything the app stores before the window opens.
    static let freshStart = "TINCAN_FRESH_START"
    /// The stand-in library that the page's data service starts from, by name (`src/test/standInBackend.ts`).
    static let library = "TINCAN_LIBRARY"
    /// Where the runner's audio server is.
    static let audioServer = "TINCAN_AUDIO_SERVER"

    private static var settings: [String: String] { ProcessInfo.processInfo.environment }

    /// If the flow asked for a fresh start, deletes everything the app stores, as if it had just been installed.
    /// It must come before anything reads any of it: first, as the app finishes launching. **Anything new that the
    /// app stores must be deleted here too.** Stops the app if it can't, as a flow would then test what an earlier
    /// one left.
    static func startFreshIfAsked() {
        guard settings[freshStart] == "yes" else { return }
        // The sign-in's keychain item (`TokenItem`), with any other password the app has.
        let status = SecItemDelete([kSecClass as String: kSecClassGenericPassword] as CFDictionary)
        guard status == errSecSuccess || status == errSecItemNotFound else {
            fatalError("Fresh start: the keychain wasn't emptied, status=\(status)")
        }
        let libraryFolder = URL.libraryDirectory
        for folder in [
            // The downloads and their records (`Downloads/`), the stored listening changes
            // (`listening-changes.jsonl`), the playback log (`playback-log.jsonl`) and the run history
            // (`playback-runs.json`).
            URL.applicationSupportDirectory,
            // The artwork, and WebKit's caches.
            URL.cachesDirectory,
            // The web view's storage: its local storage, which has the stand-in backend's records, the device's
            // records and the playback log's lines, and anything else WebKit keeps. No web view has opened yet.
            libraryFolder.appending(path: "WebKit"),
            libraryFolder.appending(path: "Cookies"),
            libraryFolder.appending(path: "HTTPStorages"),
            URL.temporaryDirectory,
        ] {
            emptyFolder(folder)
        }
        print("Fresh start: the app stores nothing")
    }

    /// Hands the launch settings to `webView`'s page before it loads, as `window.tincanLaunch`
    /// (`src/simulator/launchSettings.ts`). If the flow gave none, the page is given none.
    static func handOver(to webView: WKWebView?) {
        guard let webView, let named = settings[library] else { return }
        let given = ["library": named, "audioServer": settings[audioServer]].compactMapValues { $0 }
        guard let json = try? JSONSerialization.data(withJSONObject: given) else { return }
        webView.configuration.userContentController.addUserScript(WKUserScript(
            source: "window.tincanLaunch = \(String(decoding: json, as: UTF8.self))",
            injectionTime: .atDocumentStart, forMainFrameOnly: true
        ))
    }

    private static func emptyFolder(_ folder: URL) {
        let files = FileManager.default
        guard let names = try? files.contentsOfDirectory(atPath: folder.path) else { return }
        for name in names {
            do {
                try files.removeItem(at: folder.appending(path: name))
            } catch {
                fatalError("Fresh start: \(folder.lastPathComponent)/\(name) wasn't deleted: \(error)")
            }
        }
    }
}
#endif
