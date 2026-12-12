import UIKit
import Capacitor

class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?

    // Cover the native credential form before iOS captures the app switcher image.
    private var privacyCover: UIView?

    func sceneWillResignActive(_ scene: UIScene) {
        guard let window, let alert = window.rootViewController?.presentedViewController as? UIAlertController,
              alert.textFields?.contains(where: { $0.isSecureTextEntry }) == true, privacyCover == nil else { return }
        let cover = UIView(frame: window.bounds)
        cover.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        cover.backgroundColor = .systemBackground
        window.addSubview(cover)
        privacyCover = cover
    }

    func sceneDidBecomeActive(_ scene: UIScene) {
        privacyCover?.removeFromSuperview()
        privacyCover = nil
    }

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options connectionOptions: UIScene.ConnectionOptions) {
        guard let windowScene = scene as? UIWindowScene else { return }
        PlaybackLog.shared.connected(scene: session.persistentIdentifier)

        // The app's one web view. There is no Main.storyboard: with one named in
        // Info.plist as well, iOS makes a second controller on every launch
        // (https://github.com/ionic-team/capacitor/issues/8723).
        window = UIWindow(windowScene: windowScene)
        window?.rootViewController = TinCanViewController()
        window?.makeKeyAndVisible()

        SceneDelegateProxy.shared.scene(scene, willConnectTo: session, options: connectionOptions)
    }

    func scene(_ scene: UIScene, openURLContexts URLContexts: Set<UIOpenURLContext>) {
        SceneDelegateProxy.shared.scene(scene, openURLContexts: URLContexts)
    }

    func scene(_ scene: UIScene, continue userActivity: NSUserActivity) {
        SceneDelegateProxy.shared.scene(scene, continue: userActivity)
    }
}
