import Capacitor

/// The app's web view, with the native code in this project that JavaScript can call.
class TinCanViewController: CAPBridgeViewController {
    override func capacitorDidLoad() {
        bridge?.registerPluginInstance(AudioPlugin())
        // Ticket 02's test screen. To remove it, see src/audioSpike/.
        bridge?.registerPluginInstance(AudioSpikePlugin())
    }
}
