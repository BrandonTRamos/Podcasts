import Capacitor

/// The app's web view, with the native code in this project that JavaScript can call.
class TinCanViewController: CAPBridgeViewController {
    override func capacitorDidLoad() {
        bridge?.registerPluginInstance(AudioPlugin())
        bridge?.registerPluginInstance(AudioOutputPlugin())
        bridge?.registerPluginInstance(BooksPlugin())
        bridge?.registerPluginInstance(ChangesPlugin())
        bridge?.registerPluginInstance(DownloadsPlugin())
        bridge?.registerPluginInstance(PlaybackLogPlugin())
        bridge?.registerPluginInstance(TokensPlugin())
    }
}
