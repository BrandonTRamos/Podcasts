import MediaPlayer

/// The lock screen, Control Center, and headphone and Bluetooth buttons. It
/// shows what is playing, and passes on what is pressed. It is still the
/// spike's: ticket 07 makes it whole.
@MainActor
final class LockScreen {
    struct Shown {
        let title: String
        let position: Double
        let duration: Double?
        let speed: Float
        /// The speed now: 0 unless sound is coming out.
        let rate: Float
    }

    /// Takes over the controls.
    init(play: @escaping @MainActor () -> Void, pause: @escaping @MainActor () -> Void,
         togglePlayPause: @escaping @MainActor () -> Void) {
        let commands = MPRemoteCommandCenter.shared()
        add(commands.playCommand, play)
        add(commands.pauseCommand, pause)
        add(commands.togglePlayPauseCommand, togglePlayPause)
    }

    func show(_ shown: Shown?) {
        guard let shown else {
            MPNowPlayingInfoCenter.default().nowPlayingInfo = nil
            return
        }
        var info: [String: Any] = [
            MPNowPlayingInfoPropertyMediaType: MPNowPlayingInfoMediaType.audio.rawValue,
            MPMediaItemPropertyTitle: shown.title,
            MPNowPlayingInfoPropertyElapsedPlaybackTime: shown.position,
            MPNowPlayingInfoPropertyDefaultPlaybackRate: Double(shown.speed),
            MPNowPlayingInfoPropertyPlaybackRate: Double(shown.rate)
        ]
        if let duration = shown.duration { info[MPMediaItemPropertyPlaybackDuration] = duration }
        MPNowPlayingInfoCenter.default().nowPlayingInfo = info
    }

    private func add(_ command: MPRemoteCommand, _ handle: @escaping @MainActor () -> Void) {
        command.addTarget { _ in
            DispatchQueue.main.async { handle() }
            return .success
        }
    }
}
