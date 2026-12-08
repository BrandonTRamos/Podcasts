# 01: The app opens in a simulator on every pull request

**What to build:** Every pull request builds the real iPhone app for a simulator, starts it there, and runs one UI test that finds the sign-in screen, types into it and taps it. It is the thinnest run through everything the later tickets build on: a UI test target, a second build of the web code, and a job. It also proves, or disproves, what the spec lists under "Not yet proven". (Spec: "What is run", "The job", "Not yet proven"; stories 1, 2, 26, 30, 33, 34, 40, 41.)

**Blocked by:** None (can start immediately)

**Status:** done

**Read first:** the spec; `docs/iphone/README.md`; in `docs/iphone/capacitor-and-swift.md`, "Swift unit tests" and "The shell as a page"; in `docs/iphone/builds-and-signing.md`, the runner and its simulators; in `docs/iphone/native-audio.md`, "Measured in an iOS 27.0 simulator", whose last point says how ticket 02 ran one; that run's files, with `git show 7788c48 --stat` and `git show 7788c48:.github/temporary-simulator/run.sh`. The unit tests' target, its scheme and its job are the model for the new ones.

The owner has no Mac, so every try of the target, the scheme or the test is a cloud run. Get as much right by reading as can be, and say in the pull request how many runs it took.

- [x] A UI test target for iOS, and a shared scheme of its own that only tests. The app's scheme doesn't build it, and the unit tests' scheme is unchanged
- [x] The target takes its test files from a folder, so that a new file needs no edit to the project. If this Xcode's project format can't do that, the files are listed as the unit tests' are, and the note says so
- [x] A second build of the web code, for the simulator only. Its entry puts the services together with the real native bridge and a stand-in backend. For this ticket that backend is signed out, with nothing in the library
- [x] The release build is unchanged, and the check on what it holds also names the simulator's entry: it is in no release build
- [x] The committed native project is still what a sync makes
- [x] A new job in the pull-request iPhone workflow, with no secret and no environment. It takes the simulator's web files from the web job, picks an iOS 27 simulator that isn't the iPhone Duo, builds for testing and runs the tests. It stops at 30 minutes
- [x] The job fails if no test ran, as the unit tests' job does
- [x] A failed test is run once more. A test that passes the second time passes the job, and the job's summary names it as flaky
- [x] On failure the job keeps the result bundle, with its screenshots, and the app's data folder from the simulator, which holds the native log's file
- [x] The one flow: the app opens on the sign-in screen, found by role and name. The flow types into the email field and reads back what it typed, and taps something whose effect shows on the screen
- [x] A helper that the flow uses and later flows add to: find by role and name, and wait until something shows, up to a limit. No flow waits a fixed time
- [x] The job starts any small server on the runner, and the flow asks it for something, to prove that a test can reach the runner's own address. If the test bundle needs its own settings to allow plain http there, it has them: it is never shipped
- [x] A new note beside the other iPhone notes, linked from their index, records what was found for each point under the spec's "Not yet proven": reading and tapping the web view, building and running without signing, reaching a server on the runner, whether the keychain could be read (the sign-in screen shows only if it answered that it holds nothing), the folder of test files, and how long the job took
- [x] **If a UI test can't read or tap the web view, stop.** Push what was found, open the pull request as a draft, and say so. Don't build the fallback: the spec is revised first
- [x] The README's table of workflows names the job
- [x] `npm run check` is green, and the compile and the Swift unit tests still pass

## Comments

- 2026-12-08, PR #142: a UI test reads and taps the web view, so the spec stands. Unsigned, the simulator's keychain refuses the app (-34018), so the job signs it ad hoc, with no secret. The simulator's entry still uses `fakeAuth` and an empty `fakeDataApi`, not ticket 02's `standInBackend`, whose stand-in Cognito accepts any password: ticket 04 swaps it in and rewrites the flow's sign-in step. Findings are in `docs/iphone/simulator.md`.
