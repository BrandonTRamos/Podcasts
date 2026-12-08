import Capacitor
import WebKit

/// The app's web view, with the native code in this project that JavaScript can call.
class TinCanViewController: CAPBridgeViewController {
    override func capacitorDidLoad() {
        bridge?.registerPluginInstance(AudioPlugin())
        bridge?.registerPluginInstance(ChangesPlugin())
        bridge?.registerPluginInstance(DownloadsPlugin())
        bridge?.registerPluginInstance(PlaybackLogPlugin())
        bridge?.registerPluginInstance(TokensPlugin())
        #if targetEnvironment(simulator)
        // The page hasn't loaded yet: it does after this.
        SimulatorLaunch.handOver(to: webView)
        #endif
    }
}
