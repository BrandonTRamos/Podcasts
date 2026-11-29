import UIKit

@main
class AppDelegate: UIResponder, UIApplicationDelegate {
    func application(_ application: UIApplication,
                     didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        AudioRecords.shared.start()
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
}
