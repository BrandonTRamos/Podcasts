import XCTest

/// What a flow sees of the app, and does to it: the page in its web view, read
/// through accessibility, as the client tests read it (`src/test/ui.ts`). Things
/// are found by role and name, and waited for until they show, up to a limit. No
/// flow waits a fixed time. Flows use this, and add to it, instead of querying
/// the app themselves.
@MainActor
struct Screen {
    /// How long anything may take to show. It is long, as a simulator on a
    /// shared runner can be slow, and costs nothing when the thing shows sooner.
    static let limit: TimeInterval = 30

    let app: XCUIApplication

    /// Starts the app with nothing stored, as if just installed, and its stand-in backend's library as the one named
    /// `library` (`src/test/standInBackend.ts`). Every flow begins here, so that none finds what another left.
    static func launch(library: String) -> Screen {
        let app = XCUIApplication()
        // The launch settings, which only a simulator's build reads (`ios/App/App/SimulatorLaunch.swift`).
        app.launchEnvironment["TINCAN_LIBRARY"] = library
        app.launchEnvironment["TINCAN_FRESH_START"] = "yes"
        if let server = ProcessInfo.processInfo.environment["TINCAN_SERVER"] {
            app.launchEnvironment["TINCAN_AUDIO_SERVER"] = server
        }
        app.launch()
        return Screen(app: app)
    }

    /// Ends the app, as the listener does from the app switcher, and opens it again, finding everything as it was.
    func quitAndReopen() {
        app.terminate()
        app.launchEnvironment["TINCAN_FRESH_START"] = "no"
        app.launch()
    }

    /// Signs in from the sign-in screen, and waits until the app has opened. The stand-in backend takes any password.
    func signIn() {
        find(.heading, "Sign in to TinCan")
        let email = find(.textbox, "Email")
        email.tap()
        email.typeText("listener@example.com")
        let password = find(.password, "Password")
        password.tap()
        password.typeText("any password at all")
        find(.button, "Sign in").tap()
        waitUntilSignedIn()
    }

    /// Waits until the app is open, signed in: the tabs at its foot show only then.
    func waitUntilSignedIn(file: StaticString = #filePath, line: UInt = #line) {
        find(.button, "Library", file: file, line: line)
    }

    /// Opens the Library tab, and waits until it shows.
    func openLibrary(file: StaticString = #filePath, line: UInt = #line) {
        find(.button, "Library", file: file, line: line).tap()
        // Only the library has it.
        find(.button, "Add podcast", file: file, line: line)
    }

    /// Chooses one of the library's own actions (New category, Import OPML file, Sign out) from its "More actions".
    func chooseLibraryAction(_ name: String, file: StaticString = #filePath, line: UInt = #line) {
        openLibrary(file: file, line: line)
        find(.button, "More actions", file: file, line: line).tap()
        find(.button, name, file: file, line: line).tap()
    }

    /// What a thing is, as the client tests name it. Each is what WebKit gives
    /// UI tests for that kind of element in the page.
    enum Role {
        case button
        /// An `<h1>` to `<h6>`.
        case heading
        /// A text field that isn't a password's: its name is its label.
        case textbox
        /// A password's field: its name is its label.
        case password
        /// Text: a paragraph, or an alert's message. Its name is what it says.
        case text

        fileprivate var types: [XCUIElement.ElementType] {
            switch self {
            case .button: [.button]
            // WebKit marks a heading as a header, which a query can't ask for, and gives it as text or a group.
            case .heading: [.staticText, .other]
            case .textbox: [.textField]
            case .password: [.secureTextField]
            case .text: [.staticText]
            }
        }
    }

    /// The thing with this role and name, once it shows. Fails the flow if it doesn't within the limit.
    ///
    /// Names are matched exactly. `startingWith` matches the start of one instead, for a thing named by all the text
    /// in it, as a podcast in the library is by its title, its author and how many episodes are new.
    @discardableResult
    func find(_ role: Role, _ name: String, startingWith: Bool = false,
              file: StaticString = #filePath, line: UInt = #line) -> XCUIElement {
        let found = query(role, name, startingWith: startingWith)
        if !found.waitForExistence(timeout: Self.limit) {
            fail("Not within \(Int(Self.limit)) s: \(role) “\(name)\(startingWith ? "…" : "")”", file: file, line: line)
        }
        return found
    }

    /// Whether the thing with this role and name shows now. It doesn't wait: ask once something else has shown.
    func shows(_ role: Role, _ name: String) -> Bool {
        query(role, name, startingWith: false).exists
    }

    private func query(_ role: Role, _ name: String, startingWith: Bool) -> XCUIElement {
        let types = role.types.map { NSNumber(value: $0.rawValue) }
        let label = startingWith ? "label BEGINSWITH %@" : "label == %@"
        return app.webViews.firstMatch.descendants(matching: .any)
            .matching(NSPredicate(format: "\(label) AND elementType IN %@", name, types)).firstMatch
    }

    /// Waits until `holds` is true, up to the limit, asking again every fifth of
    /// a second. Fails the flow if it never is. Each ask reads the app afresh.
    func waitUntil(_ what: String, file: StaticString = #filePath, line: UInt = #line, _ holds: () -> Bool) {
        let end = Date.now.addingTimeInterval(Self.limit)
        while !holds() {
            guard Date.now < end else { return fail("Not within \(Int(Self.limit)) s: \(what)", file: file, line: line) }
            RunLoop.current.run(until: .now.addingTimeInterval(0.2))
        }
    }

    /// Fails the flow, keeping a picture of the screen and what UI tests could read of it.
    func fail(_ message: String, file: StaticString = #filePath, line: UInt = #line) {
        let shot = XCTAttachment(screenshot: app.screenshot())
        shot.name = "The screen"
        let tree = XCTAttachment(string: app.debugDescription)
        tree.name = "What UI tests could read"
        XCTContext.runActivity(named: message) { $0.add(shot); $0.add(tree) }
        // Also in the job's log, to be read without downloading the results.
        print("What UI tests could read when it failed:\n\(app.debugDescription)")
        XCTFail(message, file: file, line: line)
    }
}
