import MediaPlayer
import UIKit

/// The lock screen, Control Center, and the buttons on headphones and other
/// accessories. It shows what is playing, and passes on what is pressed, all
/// without JavaScript.
///
/// This is MediaPlayer's way, and not iOS 27's NowPlaying framework. Apple
/// says never to use both. Why this one, and what is known of the buttons iOS
/// draws, is in docs/iphone/native-audio.md.
@MainActor
final class LockScreen {
    enum Control: Sendable {
        case play
        case pause
        case togglePlayPause
        /// `offered` is how many seconds iOS says to move by, which is only recorded.
        case skipBack(offered: Double)
        case skipForward(offered: Double)
        /// The scrubber was moved here, in seconds.
        case seek(to: Double)

        /// What its line in the playback log says.
        var details: LogDetails {
            switch self {
            case .play: return ["control": "play"]
            case .pause: return ["control": "pause"]
            case .togglePlayPause: return ["control": "toggle"]
            case .skipBack(let offered): return ["control": "skip-back", "offered": .seconds(offered)]
            case .skipForward(let offered): return ["control": "skip-forward", "offered": .seconds(offered)]
            case .seek(let seconds): return ["control": "seek", "to": .seconds(seconds)]
            }
        }
    }

    private let center = MPRemoteCommandCenter.shared()
    private let use: @MainActor @Sendable (Control) -> Void
    private let keptArtwork: @MainActor (URL) -> URL?
    /// Those that are on while an episode is loaded.
    private var commands: [MPRemoteCommand] = []
    private var areOn = false
    private var nowPlaying: NowPlaying?
    private var toldAt = Date()
    private var artwork = Artwork<MPMediaItemArtwork>()

    /// Takes over the controls. `use` is called with each one used. Make only one of these: each adds its own
    /// handlers, so with two, one press would act twice. `keptArtwork` finds a picture that was kept on the phone, by
    /// its address.
    init(
        keptArtwork: @escaping @MainActor (URL) -> URL?, use: @escaping @MainActor @Sendable (Control) -> Void
    ) {
        self.keptArtwork = keptArtwork
        self.use = use
        add(center.playCommand) { _ in .play }
        add(center.pauseCommand) { _ in .pause }
        add(center.togglePlayPauseCommand) { _ in .togglePlayPause }
        add(center.skipBackwardCommand) { event in
            .skipBack(offered: (event as? MPSkipIntervalCommandEvent)?.interval ?? 0)
        }
        add(center.skipForwardCommand) { event in
            .skipForward(offered: (event as? MPSkipIntervalCommandEvent)?.interval ?? 0)
        }
        add(center.changePlaybackPositionCommand) { event in
            guard let position = (event as? MPChangePlaybackPositionCommandEvent)?.positionTime,
                  position.isFinite else { return nil }
            return .seek(to: position)
        }
        // Commands start on, with or without a handler, and iOS may draw buttons for them in place of the skips.
        // **Ticket 10's next button**: take `nextTrackCommand` from here, `add` it above, and turn it on in `turn` only
        // while something is queued. iOS may not draw it beside the skips: read docs/iphone/native-audio.md first.
        let unused: [MPRemoteCommand] = [
            center.nextTrackCommand, center.previousTrackCommand, center.seekForwardCommand,
            center.seekBackwardCommand, center.stopCommand, center.changePlaybackRateCommand
        ]
        unused.forEach { $0.isEnabled = false }
    }

    /// How many seconds the skip buttons say they move by. `QueuePlayer` does the moving.
    func setSkips(back: Double, forward: Double) {
        center.skipBackwardCommand.preferredIntervals = [NSNumber(value: back)]
        center.skipForwardCommand.preferredIntervals = [NSNumber(value: forward)]
    }

    /// Shows this, with the picture at this address once it has been fetched. Nil when nothing is loaded.
    func show(_ nowPlaying: NowPlaying?, artwork address: URL?) {
        self.nowPlaying = nowPlaying
        turn(on: nowPlaying != nil)
        fetch(artwork.show(address))
        tell()
    }

    /// The episode has played on. iOS moves the position on by itself, so it is told only if it has that wrong, as
    /// when a seek didn't land quite where it was asked to.
    func played(to now: NowPlaying) {
        guard let nowPlaying, nowPlaying.isOff(from: now, after: Date().timeIntervalSince(toldAt)) else { return }
        self.nowPlaying = now
        tell()
    }

    /// Tries again for a picture that could not be fetched.
    func fetchMissingArtwork() {
        fetch(artwork.fetchMissing())
    }

    /// Off when nothing is loaded, so that no press is taken that nothing can be done with.
    private func turn(on: Bool) {
        guard on != areOn else { return }
        areOn = on
        commands.forEach { $0.isEnabled = on }
    }

    /// Everything each time, so that nothing of an earlier episode is left.
    private func tell() {
        toldAt = Date()
        guard let nowPlaying else {
            MPNowPlayingInfoCenter.default().nowPlayingInfo = nil
            return
        }
        var info: [String: Any] = [
            MPNowPlayingInfoPropertyMediaType: MPNowPlayingInfoMediaType.audio.rawValue,
            MPMediaItemPropertyTitle: nowPlaying.title,
            MPNowPlayingInfoPropertyElapsedPlaybackTime: nowPlaying.position,
            MPNowPlayingInfoPropertyDefaultPlaybackRate: nowPlaying.speed,
            MPNowPlayingInfoPropertyPlaybackRate: nowPlaying.rate
        ]
        if let podcast = nowPlaying.podcast { info[MPMediaItemPropertyArtist] = podcast }
        if let duration = nowPlaying.duration { info[MPMediaItemPropertyPlaybackDuration] = duration }
        if let picture = artwork.picture { info[MPMediaItemPropertyArtwork] = picture }
        MPNowPlayingInfoCenter.default().nowPlayingInfo = info
    }

    private func fetch(_ address: URL?) {
        guard let address else { return }
        let kept = keptArtwork(address)
        Task {
            let picture = await ArtworkFile.load(address, kept: kept)
            if artwork.fetched(picture.map(itemArtwork), from: address), nowPlaying != nil { tell() }
        }
    }

    /// `control` is which control an event is, or nil for one that says nothing to act on.
    private func add(_ command: MPRemoteCommand, _ control: @escaping @Sendable (MPRemoteCommandEvent) -> Control?) {
        command.isEnabled = false
        commands.append(command)
        let use = use
        // Apple doesn't say which thread this is called on.
        command.addTarget { @Sendable event in
            guard let control = control(event) else { return .commandFailed }
            if Thread.isMainThread {
                // Done before this returns. After it, iOS may suspend the app again, as when it was paused and locked.
                MainActor.assumeIsolated { use(control) }
            } else {
                // Waiting for the main thread here could stop both.
                DispatchQueue.main.async { use(control) }
            }
            return .success
        }
    }
}

/// Outside the class, as iOS asks for the picture on a thread of its own, where code that belongs to the main one is
/// said to end the app (docs/iphone/native-audio.md). It must answer at once, so the picture is ready by now.
private func itemArtwork(_ picture: CGImage) -> MPMediaItemArtwork {
    let image = UIImage(cgImage: picture)
    return MPMediaItemArtwork(boundsSize: image.size) { @Sendable _ in image }
}
