import UIKit

@main
class AppDelegate: UIResponder, UIApplicationDelegate {
    private let crashReports = CrashReports()

    func application(_ application: UIApplication,
                     didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        PlaybackLog.shared.start()
        crashReports.start()
        Downloader.shared.start()
        removeAudioTestFiles()
        return true
    }

    /// Removes what ticket 02's audio test screen left on the phone, the first time that this runs.
    private func removeAudioTestFiles() {
        let stored = "audioSpike.stored"
        let folder = URL.applicationSupportDirectory.appending(path: "audio-spike")
        if UserDefaults.standard.object(forKey: stored) != nil { UserDefaults.standard.removeObject(forKey: stored) }
        if FileManager.default.fileExists(atPath: folder.path) { try? FileManager.default.removeItem(at: folder) }
    }

    func application(_ application: UIApplication,
                     configurationForConnecting connectingSceneSession: UISceneSession,
                     options: UIScene.ConnectionOptions) -> UISceneConfiguration {
        let config = UISceneConfiguration(name: "Default Configuration",
                                          sessionRole: connectingSceneSession.role)
        config.delegateClass = SceneDelegate.self
        return config
    }

    /// iOS has woken or launched the app as its background downloads are done. That may be without its window.
    func application(_ application: UIApplication,
                     handleEventsForBackgroundURLSession identifier: String,
                     completionHandler: @escaping () -> Void) {
        Downloader.shared.handleEvents(for: identifier, completionHandler)
    }

    /// The listener has closed the app from the app switcher, or, says Apple, iOS can no longer show the window. If the
    /// app wasn't running, this comes at its next launch. It doesn't come when iOS takes a window's memory back.
    func application(_ application: UIApplication, didDiscardSceneSessions sceneSessions: Set<UISceneSession>) {
        for session in sceneSessions { PlaybackLog.shared.closed(scene: session.persistentIdentifier) }
    }
}
