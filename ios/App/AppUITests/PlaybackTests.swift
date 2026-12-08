import XCTest

/// Playing a real file from the runner's audio server through Apple's player, the real audio plugin, from the app's
/// own controls, read from the position that now playing shows. Flows 3 and 4 of the spec. The client tests' models
/// are `src/IphonePlayback.test.tsx` and `src/IphoneListening.test.tsx`.
///
/// Real audio is not exact, and UI tests take a moment to read the screen, so positions and speeds are checked within
/// wide limits (docs/iphone/simulator.md).
final class PlaybackTests: XCTestCase {
    /// The tone a minute long, in the library "tones" (`src/test/standInBackend.ts`).
    private let episode = "A minute of tone"

    override func setUpWithError() throws {
        continueAfterFailure = false
    }

    /// Played, the position moves. Paused, it holds. Each skip lands where it sends it. At a higher speed, the position
    /// moves faster than the clock.
    @MainActor
    func testPlaysPausesSkipsAndPlaysFaster() {
        let screen = openNowPlaying()

        screen.waitUntilPosition(atLeast: 3)

        screen.find(.button, "Pause").tap()
        screen.find(.button, "Play")
        let paused = screen.position()
        // Watched for a while, as a hold can only be seen over time.
        let end = Date.now.addingTimeInterval(4)
        while Date.now < end {
            XCTAssertEqual(screen.position(), paused, accuracy: 1, "Moved while paused")
        }

        screen.find(.button, "Skip forward 30 seconds").tap()
        screen.waitUntilPosition(near: paused + 30)
        screen.find(.button, "Skip back 15 seconds").tap()
        screen.waitUntilPosition(near: paused + 15)

        let speed = screen.playFastest()
        XCTAssertGreaterThanOrEqual(speed, 2, "The speed slider went no higher")
        screen.find(.button, "Play").tap()
        screen.waitUntilPosition(atLeast: paused + 17)
        // From before the first read starts to after the last ends: longer than the position had to move, so the
        // speed measured is never more than the true one.
        let started = Date.now
        let from = screen.position()
        screen.waitUntilPosition(atLeast: from + 20)
        let moved = screen.position() - from
        let rate = moved / Date.now.timeIntervalSince(started)
        print("At \(speed)×, the position moved \(moved) s at \(rate) s a second, or more")
        XCTAssertGreaterThan(rate, 1.5, "At \(speed)×, the position moved no faster than the clock")
    }

    /// Played part-way and paused, then quit and opened again, the app shows the episode at that place, and plays on
    /// from there.
    @MainActor
    func testKeepsThePlaceOverAQuitAndPlaysOnFromIt() {
        let screen = openNowPlaying()
        screen.waitUntilPosition(atLeast: 8)
        screen.find(.button, "Pause").tap()
        screen.find(.button, "Play")
        let place = screen.position()

        screen.quitAndReopen()

        screen.waitUntilSignedIn()
        screen.openNowPlaying(episode)
        screen.waitUntilPosition(near: place)
        screen.find(.button, "Play").tap()
        screen.waitUntil("playing on from \(Int(place)) s") {
            let now = screen.position()
            XCTAssertGreaterThanOrEqual(now, place - 2, "Played from before the place kept")
            return now >= place + 3
        }
    }

    /// Starts fresh with the tones, signs in, plays the minute-long one and opens now playing.
    @MainActor
    private func openNowPlaying() -> Screen {
        let screen = Screen.launch(library: "tones")
        screen.signIn()
        screen.openShow("The Tone Show")
        screen.play(episode)
        screen.openNowPlaying(episode)
        return screen
    }
}
