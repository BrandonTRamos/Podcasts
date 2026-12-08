import XCTest

/// Signing in, and staying signed in, through Amplify's own code in the real web view, with the tokens in the
/// simulator's keychain through the real tokens plugin (docs/iphone/sign-in.md). Flows 1 and 2 of the spec. The client
/// tests' model is `src/StandInBackend.test.tsx`.
final class SignInTests: XCTestCase {
    override func setUpWithError() throws {
        continueAfterFailure = false
    }

    /// Opened with nothing stored, the app asks to sign in. That screen shows only if the keychain answered that it
    /// holds nothing: one that couldn't be read would open on the library. Signed in, it shows the library it was
    /// started with.
    @MainActor
    func testSignsInAndSeesTheLibrary() {
        let screen = Screen.launch(library: "one show")

        screen.signIn()

        screen.openLibrary()
        screen.find(.button, "The Example Show", startingWith: true)
    }

    /// The sign-in outlasts a quit, so the keychain held it. Signing out empties the keychain, so the next launch asks
    /// to sign in again.
    @MainActor
    func testStaysSignedInUntilSignedOut() {
        let screen = Screen.launch(library: "one show")
        screen.signIn()

        screen.quitAndReopen()

        screen.waitUntilSignedIn()
        XCTAssertFalse(screen.shows(.heading, "Sign in to TinCan"), "Asked to sign in again after a quit")
        screen.openLibrary()
        screen.find(.button, "The Example Show", startingWith: true)

        screen.chooseLibraryAction("Sign out")
        screen.find(.heading, "Sign in to TinCan")

        screen.quitAndReopen()

        screen.find(.heading, "Sign in to TinCan")
        XCTAssertFalse(screen.shows(.button, "Library"), "Signed in after signing out and a quit")
    }
}
