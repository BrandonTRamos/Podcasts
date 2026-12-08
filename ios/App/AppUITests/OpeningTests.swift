import XCTest

/// The app opens in the simulator, and a UI test can read and use its page.
final class OpeningTests: XCTestCase {
    override func setUpWithError() throws {
        continueAfterFailure = false
    }

    /// Opened for the first time, the app asks to sign in. That screen shows
    /// only if the keychain answered that it holds nothing: one that couldn't be
    /// read would open on the library (docs/iphone/sign-in.md).
    @MainActor
    func testOpensOnTheSignInScreen() throws {
        // A test can reach the runner, as later flows reach the audio server.
        XCTAssertEqual(try Runner.ask("hello.txt").trimmingCharacters(in: .whitespacesAndNewlines), "hello from the runner")

        let app = XCUIApplication()
        app.launch()
        let screen = Screen(app: app)

        screen.find(.heading, "Sign in to TinCan")

        let email = screen.find(.textbox, "Email")
        email.tap()
        email.typeText("someone@example.com")
        screen.waitUntil("the email field holds what was typed") { email.value as? String == "someone@example.com" }

        let password = screen.find(.password, "Password")
        password.tap()
        password.typeText("not the password")

        // The stand-in backend knows no such account, so the page says so.
        screen.find(.button, "Sign in").tap()
        screen.find(.text, "Incorrect email or password.")
    }
}
