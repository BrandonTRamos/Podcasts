import UIKit

@main
class AppDelegate: UIResponder, UIApplicationDelegate {
    private let crashReports = CrashReports()

    func application(_ application: UIApplication,
                     didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        #if targetEnvironment(simulator)
        // Before anything reads what the app stores: a UI test may have asked for it all to go.
        SimulatorLaunch.startFreshIfAsked()
        #endif
        PlaybackLog.shared.start()
        crashReports.start()
        Downloader.shared.start()
        return true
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
