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

## Found by ticket 01

The spec's "Not yet proven", on the `xcode-27` runner.

- **Reading and tapping the web view**: _to be filled from the cloud runs._
- **Building and running without signing**: _to be filled._
- **Reaching a server on the runner**: _to be filled._
- **The keychain**: _to be filled._
- **A folder of test files**: _to be filled._
- **How long the job took**: _to be filled._
