# The app in a simulator (simulator tests, ticket 01)

Every pull request runs the real iPhone app in an iOS simulator, and UI tests use it through its screen. Spec: `.scratch/tincan-simulator-tests/spec.md`. This note says how it is built and run, how to add a flow, how to read a failure, and what ticket 01 found.

## What runs

- **The app**: the same shell, Swift and native bridge as a signed build, in the Release configuration, built for a simulator and signed ad hoc, with no team, profile or secret. Its web code is the simulator's build (below), so nothing outside the runner is asked anything.
- **The simulator's web code**: `npm run sync:simulator`, which is `vite build --mode simulator` and a sync. It is the same page, opened by `src/simulator/main.tsx` in place of `src/main.tsx` (`vite.config.ts` swaps the script in `index.html`). That entry gives `assembleIphoneServices` the real native bridge and a stand-in backend. For now the backend is `fakeAuth` and an empty `fakeDataApi` from `src/test/fakes.ts`: it opens signed out, with nothing in the library, and refuses every sign-in.
- **None of it is in a signed build.** `iphone-web.yml` builds it only when `iphone.yml` asks (`simulator: true`), after the app's own build has been handed over, and hands it over as a second artifact, `iphone-simulator-web`. `iphone-release.yml` never asks. `scripts/iphone/clientBuilds.test.ts` fails if `src/simulator/` or `src/test/` is in the app's build.
- **The UI tests**: the `AppUITests` target, an iOS UI testing bundle, and its own shared scheme, `AppUITests`, which only tests. The `App` scheme doesn't build it, and the `AppTests` scheme is as it was.
- **The job**: "Simulator tests" in `iphone.yml`, beside the compile and the Swift unit tests, with no secret and no environment. It runs `scripts/iphone/simulator-tests.sh`, which:
  - picks an iPhone with iOS 27 that isn't the iPhone Duo (the only one on 27.1 on this image), and starts it while the app builds;
  - starts a small server on the runner, at `127.0.0.1:8765`, and tells the tests where it is (`TEST_RUNNER_TINCAN_SERVER`; xcodebuild passes on any `TEST_RUNNER_` variable without the prefix);
  - builds for testing, signed ad hoc (`CODE_SIGN_IDENTITY=-`, with no team or profile: unsigned, the keychain refuses the app), then runs the tests, each failed one once more (`-retry-tests-on-failure -test-iterations 2`);
  - reads the result bundle, writes what ran to the job's summary, with any test that failed and then passed named as **flaky**, and fails if no test ran, as `xcodebuild` passes when it finds none.
- It stops at 30 minutes.

## Adding a flow

- Put `XTests.swift` in `ios/App/AppUITests/`. Nothing else: the target takes every file in that folder (a "synchronized folder", which needs the project format of Xcode 16 or later, `objectVersion = 77`). Don't list it in `project.pbxproj`.
- A flow is a `@MainActor` test method, as in `OpeningTests.swift`. It launches the app with `XCUIApplication()` and uses it only through `Screen` (`Screen.swift`): `find(role, name)` and `waitUntil`. Add what later flows share to `Screen`, as the client tests add to `src/test/ui.ts`. Flows don't query the app themselves.
- **Find by role and name**, as the client tests do. A field's name is its label, a button's is its text, and text's is what it says. Names are matched exactly.
- **Never wait a fixed time.** `find` waits until the thing shows, and `waitUntil` until something holds, each up to `Screen.limit` (30 s). Both fail the flow when the limit passes, with a picture of the screen and what UI tests could read of it.
- **`Runner.ask(path)`** fetches from the job's server. The server is the runner, at its own address, so the tests need no exception for plain http.
- Every cloud run is a try. The owner has no Mac, so a flow is written by reading, and the pull request says how many runs it took.

## Reading a failure

- The job's log has the test's failure, and, from `Screen.fail`, the whole tree that UI tests could read when it failed. Most failures can be read there.
- On failure the job keeps `simulator-results` for 14 days: `tests.xcresult`, the result bundle, with a screenshot at each failure; `app-data`, the app's data folder from the simulator; and `server.log`, the server's own log. Get it with `gh run download <run> -n simulator-results`.
- **The playback log** is in two places in `app-data`, as on a phone (`playback-log.md`). Native lines not yet taken by JavaScript are in `Library/Application Support/playback-log.jsonl`. The rest, native lines included, is in the web view's storage, `Library/WebKit/com.brandontramos.tincan/WebsiteData/Default/*/*/LocalStorage/localstorage.sqlite3`, as UTF-16: `strings -e l localstorage.sqlite3 | grep native` reads it. The run history is `Library/Application Support/playback-runs.json`.
- The screenshots are attachments in the result bundle. With no Mac to open it in Xcode, a step on the runner can take them out: `xcrun xcresulttool export attachments --path tests.xcresult --output-path out`.

## Found by ticket 01 (2026-12-08)

The spec's "Not yet proven", on the `xcode-27` runner (Xcode 27.1, its default), in an iPhone 17 simulator with iOS 27.0. It took 4 cloud runs (PR #142): the first found the keychain refusing an unsigned app, and the third tried a faster build.

- **Reading and tapping the web view: it works.** UI tests read the page through accessibility, with the labels the client tests find things by. In what UI tests read, a heading is a group (`Other`) named by its text, with its text inside it (`StaticText`); a field is a `TextField` or `SecureTextField` named by its label; a button is a `Button` named by its text. Typing into a field and reading it back as its `value` worked, and so did tapping a button and seeing its effect. The tree is printed in the log when a flow fails, which is the quickest way to see what a new screen gives.
- **Building and running without signing: built, ran, but no keychain.** An unsigned build (`CODE_SIGNING_ALLOWED=NO`) builds, installs, launches and is driven by the UI tests. But it has no entitlements, and the simulator's keychain refuses it: the log said `native keychain not read status=-34018` (`errSecMissingEntitlement`) and `sign-in not read from the keychain`, and the app opened on Latest, as it should when the keychain can't be read. **Signed ad hoc** (`CODE_SIGN_IDENTITY=-`, no team, no profile, no secret), the keychain answered that it held nothing, and the app opened on the sign-in screen.
- **Reaching a server on the runner: it works.** A test fetched a file from `http://127.0.0.1:8765` on the runner, served by `python3 -m http.server`, with no setting for plain http in the test bundle: Apple's rules for plain http leave out connections to an IP address. The app itself has not yet asked the runner for anything. It will need the job's exception for plain http (the spec's "The audio stand-in").
- **The keychain**: see above. Only read, and found empty, so far. Writing and reading back a sign-in is ticket 04's.
- **A folder of test files: it works.** The target takes `ios/App/AppUITests/` as a synchronized folder. That needed the project's format raised from `objectVersion = 60` to `77` (`preferredProjectObjectVersion = 77`, in place of `compatibilityVersion`). The compile, the `App` scheme and the Swift unit tests were unaffected, and a sync leaves the project as it is. The `xcode` npm package in `capacitor-and-swift.md` still parses it.
- **How long the job took**: about 15 minutes when the test passes (14 min 54 s), 18½ when it fails and is run again. **Building for testing takes most of it**: 11 minutes, though the compile job builds the same app for a phone in about 1, and it printed nothing for its first 7. Building for any simulator on arm64 alone (`generic/platform=iOS Simulator ARCHS=arm64`) was tried and took 12½, so it wasn't kept. Untried: starting the simulator after the build and not during it, in case the two slow each other. The simulator was ready 10 to 15 s after the build. The test step takes 3 minutes for a test of 1 to 1¼, most of the rest being the test runner starting.
