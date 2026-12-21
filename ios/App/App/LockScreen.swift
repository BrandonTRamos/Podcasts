import MediaPlayer
import UIKit

/// The lock screen, Control Center, and the buttons on headphones and other
/// accessories. It shows what is playing, and passes on what is pressed, all
/// without JavaScript.
///
/// This is MediaPlayer's way, and not iOS 27's NowPlaying framework. Apple
/// says never to use both. Why this one, and what is known of the buttons iOS
/// draws, is in docs/iphone/lock-screen.md.
@MainActor
final class LockScreen {
    typealias Control = QueuePlayer.Control

    private let center = MPRemoteCommandCenter.shared()
    private let use: @MainActor @Sendable (Control) -> Void
    private let keptArtwork: @MainActor (URL) -> URL?
    /// Those that are on while an episode is loaded.
    private var commands: [MPRemoteCommand] = []
    private var handlers: [(MPRemoteCommand, Any)] = []
    private var generation = 0
    private var areOn = false
    /// There is an episode to move on to.
    private var hasNext = false
    private var nowPlaying: NowPlaying?
    private var toldAt = Date()
    private var artwork = Artwork<MPMediaItemArtwork>()
    private var fetchingArtwork: Task<Void, Never>?
    private var fetchingArtworkAddress: URL?
    private var bookId: String?
    private var cover: MPMediaItemArtwork?
    private var fetchingCover: Task<Void, Never>?

    /// Takes over the controls. `use` is called with each one used. Make only one of these: each adds its own
    /// handlers, so with two, one press would act twice. `keptArtwork` finds a picture that was kept on the phone, by
    /// its address.
    init(
        keptArtwork: @escaping @MainActor (URL) -> URL?, use: @escaping @MainActor @Sendable (Control) -> Void
    ) {
        self.keptArtwork = keptArtwork
        self.use = use
        resetControls()
    }

    /// Called with nothing loaded. A press may already be waiting for the main
    /// queue when accounts change, even if both listeners play the same item.
    func resetControls() {
        generation += 1
        fetchingArtwork?.cancel()
        fetchingArtwork = nil
        fetchingArtworkAddress = nil
        artwork = Artwork()
        for (command, target) in handlers { command.removeTarget(target) }
        handlers.removeAll()
        commands.removeAll()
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
        // iOS may not draw this beside the skips, which stay on with it: read docs/iphone/lock-screen.md. Not among
        // `commands`, as it is on only while there is something to move on to.
        handle(center.nextTrackCommand) { _ in .next }
        // Commands start on, with or without a handler, and iOS may draw buttons for them in place of the skips.
        let unused: [MPRemoteCommand] = [
            center.previousTrackCommand, center.seekForwardCommand, center.seekBackwardCommand, center.stopCommand,
            center.changePlaybackRateCommand
        ]
        unused.forEach { $0.isEnabled = false }
    }

    /// How many seconds the skip buttons say they move by. `QueuePlayer` does the moving.
    func setSkips(back: Double, forward: Double) {
        center.skipBackwardCommand.preferredIntervals = [NSNumber(value: back)]
        center.skipForwardCommand.preferredIntervals = [NSNumber(value: forward)]
    }

    /// Whether there is an episode to move on to, for the next button.
    func setHasNext(_ hasNext: Bool) {
        self.hasNext = hasNext
        turnNext()
    }

    /// Shows this, with the picture at this address once it has been fetched. Nil when nothing is loaded.
    func show(_ nowPlaying: NowPlaying?, artwork address: URL?, book: String?) {
        if book != bookId {
            fetchingCover?.cancel()
            fetchingCover = nil
            cover = nil
            bookId = book
            fetchCover()
        }
        self.nowPlaying = nowPlaying
        turn(on: nowPlaying != nil)
        if address != fetchingArtworkAddress {
            fetchingArtwork?.cancel()
            fetchingArtwork = nil
            fetchingArtworkAddress = nil
        }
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
        fetchCover()
    }

    private func fetchCover() {
        guard let bookId, cover == nil, fetchingCover == nil else { return }
        fetchingCover = Task { [weak self] in
            let bytes = await BooksPlugin.books.cover(id: bookId)
            guard !Task.isCancelled else { return }
            let image: CGImage?
            if let bytes {
                image = await ArtworkFile.decode(bytes)
            } else {
                image = nil
            }
            guard !Task.isCancelled, let self, self.bookId == bookId else { return }
            self.fetchingCover = nil
            if let image {
                self.cover = itemArtwork(image)
                self.tell()
            }
        }
    }

    /// Off when nothing is loaded, so that no press is taken that nothing can be done with.
    private func turn(on: Bool) {
        guard on != areOn else { return }
        areOn = on
        commands.forEach { $0.isEnabled = on }
        turnNext()
    }

    private func turnNext() {
        let isOn = areOn && hasNext
        if center.nextTrackCommand.isEnabled != isOn { center.nextTrackCommand.isEnabled = isOn }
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
        if let picture = cover ?? artwork.picture { info[MPMediaItemPropertyArtwork] = picture }
        MPNowPlayingInfoCenter.default().nowPlayingInfo = info
    }

    private func fetch(_ address: URL?) {
        guard let address else { return }
        fetchingArtwork?.cancel()
        fetchingArtworkAddress = address
        let installed = generation
        let kept = keptArtwork(address)
        fetchingArtwork = Task { [weak self] in
            let picture = await ArtworkFile.load(address, kept: kept)
            guard !Task.isCancelled, let self, installed == self.generation else { return }
            if self.fetchingArtworkAddress == address {
                self.fetchingArtwork = nil
                self.fetchingArtworkAddress = nil
            }
            if self.artwork.fetched(picture.map(itemArtwork), from: address), self.nowPlaying != nil { self.tell() }
        }
    }

    /// One that is on while an episode is loaded.
    private func add(_ command: MPRemoteCommand, _ control: @escaping @Sendable (MPRemoteCommandEvent) -> Control?) {
        commands.append(command)
        handle(command, control)
    }

    /// `control` is which control an event is, or nil for one that says nothing to act on.
    private func handle(_ command: MPRemoteCommand, _ control: @escaping @Sendable (MPRemoteCommandEvent) -> Control?) {
        command.isEnabled = false
        let installed = generation
        let use: @MainActor @Sendable (Control) -> Void = { [weak self] control in
            guard let self, self.generation == installed, self.areOn else { return }
            self.use(control)
        }
        // Apple doesn't say which thread this is called on.
        let target = command.addTarget { @Sendable event in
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
        handlers.append((command, target))
    }
}

/// Outside the class, as iOS asks for the picture on a thread of its own, where code that belongs to the main one is
/// said to end the app (docs/iphone/lock-screen.md). It must answer at once, so the picture is ready by now.
private func itemArtwork(_ picture: CGImage) -> MPMediaItemArtwork {
    let image = UIImage(cgImage: picture)
    return MPMediaItemArtwork(boundsSize: image.size) { @Sendable _ in image }
}
