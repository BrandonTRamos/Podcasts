import AVFoundation
import AVKit
import Capacitor
import UIKit
import WebKit

/// The web page reserves room in Now Playing. The listener taps Apple's actual picker there.
/// Routing is independent of the recording, the playback engine and the player's command order.
@objc(AudioOutputPlugin)
public class AudioOutputPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "AudioOutputPlugin"
    public let jsName = "AudioOutput"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "place", returnType: CAPPluginReturnPromise)
    ]

    @MainActor private weak var control: AudioOutputView?

    @objc func place(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            guard call.getBool("visible") == true else {
                self.control?.hide()
                call.resolve()
                return
            }
            guard let webView = self.webView,
                  let x = call.getDouble("x"), let y = call.getDouble("y"),
                  let width = call.getDouble("width"), let height = call.getDouble("height"),
                  x.isFinite, y.isFinite, width.isFinite, height.isFinite, width >= height, height > 0 else {
                self.control?.removeFromSuperview()
                call.reject("Needs a visible output control", "INVALID")
                return
            }
            let view = self.control ?? AudioOutputView(in: webView)
            view.frame = CGRect(x: x, y: y, width: width, height: height)
            switch call.getString("theme") {
            case "dark": view.overrideUserInterfaceStyle = .dark
            case "light": view.overrideUserInterfaceStyle = .light
            default: view.overrideUserInterfaceStyle = .unspecified
            }
            view.show(in: webView)
            self.control = view
            call.resolve()
        }
    }
}

/// Keep accessory names on the phone, out of bridge calls, storage and the playback log.
private final class AudioOutputView: UIView, AVRoutePickerViewDelegate {
    private let name = UILabel()
    private let picker = AVRoutePickerView()
    private var loading: NSKeyValueObservation?
    private var presenting = false
    private var hideWhenDone = false

    init(in webView: WKWebView) {
        super.init(frame: .zero)
        name.font = .preferredFont(forTextStyle: .subheadline)
        name.adjustsFontForContentSizeCategory = true
        name.maximumContentSizeCategory = .accessibilityMedium
        name.textAlignment = .center
        name.lineBreakMode = .byTruncatingMiddle
        name.accessibilityLabel = "Audio output"
        addSubview(name)
        picker.delegate = self
        picker.prioritizesVideoDevices = false
        picker.tintColor = .label
        picker.activeTintColor = .systemBlue
        picker.accessibilityLabel = "Change audio output"
        addSubview(picker)

        for event in [AVAudioSession.routeChangeNotification, AVAudioSession.mediaServicesWereResetNotification,
                      AVAudioSession.didBecomeActiveNotification, UIScene.didActivateNotification] {
            NotificationCenter.default.addObserver(self, selector: #selector(refresh(_:)), name: event, object: nil)
        }
        showCurrentOutput()

        // Capacitor can reload after a web process exit without unmounting React or replacing the plugin.
        loading = webView.observe(\.isLoading, options: [.new]) { [weak self] _, change in
            if change.newValue == true {
                DispatchQueue.main.async { [weak self] in self?.removeFromSuperview() }
            }
        }
    }

    required init?(coder: NSCoder) { return nil }

    func show(in webView: WKWebView) {
        hideWhenDone = false
        if superview == nil { webView.addSubview(self) }
    }

    // Keep the presentation anchor alive if the system sheet itself makes the page report hidden.
    func hide() {
        if presenting { hideWhenDone = true } else { removeFromSuperview() }
    }

    func routePickerViewWillBeginPresentingRoutes(_ routePickerView: AVRoutePickerView) {
        presenting = true
    }

    func routePickerViewDidEndPresentingRoutes(_ routePickerView: AVRoutePickerView) {
        presenting = false
        if hideWhenDone { removeFromSuperview() } else { showCurrentOutput() }
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        let (button, label) = bounds.divided(atDistance: bounds.height, from: .maxXEdge)
        picker.frame = button
        name.frame = label
        name.isHidden = label.isEmpty
    }

    // The centered name is a status label. Allow swipes over it to scroll the underlying player.
    override func point(inside point: CGPoint, with event: UIEvent?) -> Bool {
        picker.frame.contains(point)
    }

    // Route notifications can arrive off the main thread. Read the latest route when we draw it.
    @objc private nonisolated func refresh(_ notification: Notification) {
        DispatchQueue.main.async { [weak self] in self?.showCurrentOutput() }
    }

    private func showCurrentOutput() {
        let outputs = AVAudioSession.sharedInstance().currentRoute.outputs
        let title = outputs.map { port in
            switch port.portType {
            case .builtInSpeaker, .builtInReceiver: return "iPhone"
            default: return port.portName
            }
        }.joined(separator: ", ")
        name.text = title.isEmpty ? "Audio output" : title
        name.accessibilityValue = title.isEmpty ? nil : title
    }
}
