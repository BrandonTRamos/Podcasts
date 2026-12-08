# TinCan: simulator tests of the iPhone app

Status: ready-for-agent

Tickets: `issues/01` to `issues/08`. See "Order of work".

## Problem Statement

The iPhone app is the only way I listen (ADR 3), and nothing automatic ever runs it.

- **Every client test runs over a stand-in.** About 580 client tests build the app over the stand-in native bridge, in a made-up browser. They say that the screens ask the right things of native code. They say nothing of whether the Swift does them.
- **The Swift that matters most is untested.** About 250 Swift unit tests cover the logic that could be separated from Apple's classes. The code that calls Apple's player, downloads files, reads the keychain and answers the bridge is only compiled.
- **The stand-in can drift from the Swift.** A bridge method can be renamed, or answer in another shape, on one side only. Lint, typecheck, both test suites and the compile would all still pass.
- **The only proof is my phone, and I mostly didn't do it.** Most of the iPhone tickets' phone checks were accepted untried. Each one costs a signed build, a TestFlight update and my time.
- **There is no other client to fall back on.** A fault in the bridge reaches me as a podcast that won't play.

The app has run in a simulator once, by hand, for ticket 02 (2026-11-28). It played, moved on to the next item, and kept its records over a relaunch. That workflow was removed afterwards.

## Solution

Every pull request runs the real iPhone app in an iOS simulator and uses it as I would.

- The app is the real shell, the real Swift and the real bridge, with the screens built from the same code.
- Tests tap what is on the screen and read what the screen says. They sign in, play, pause, seek, queue, download, quit and open the app again.
- Nothing outside the runner is touched. A stand-in backend takes the place of AWS, and a small server on the runner takes the place of the podcasts' audio files. So it needs no secret, and it runs on any pull request.
- A failure leaves screenshots, the playback log and the server's record of what was asked of it.
- It is one more job beside the compile and the Swift unit tests. A red run means the app I would install is broken.

It does not replace the phone checks. A simulator does not lock or suspend an app as a phone does, so the lock screen, interruptions and long listening while locked stay with me.

## User Stories

1. As the owner, I want every pull request to run the real iPhone app, so that a change that breaks it is caught before I install it.
2. As the owner, I want the tests to use the app through its screen, so that they prove what I would see and not what the code believes.
3. As the owner, I want the real Swift plugins behind those screens, so that a fault in them is found without my phone.
4. As the owner, I want a bridge method that differs between the page and the Swift to fail a test, so that the stand-in native bridge can't drift unnoticed.
5. As the owner, I want a test that signs in, so that the sign-in screen and Amplify's own sign-in code are run in the real web view.
6. As the owner, I want a test that quits the app and opens it still signed in, so that the keychain is proven to hold the sign-in.
7. As the owner, I want a test that signs out, quits and opens on the sign-in screen, so that signing out is proven to clear the keychain.
8. As the owner, I want a test that plays an episode and sees the position move, so that Apple's player is proven to start from the app's play button.
9. As the owner, I want a test that pauses and sees the position hold, so that a pause is proven to reach native code.
10. As the owner, I want a test that skips forward and back, so that a seek is proven to land where the screen says.
11. As the owner, I want a test that plays faster and sees the position move faster, so that the speed is proven to be applied.
12. As the owner, I want a test that quits part-way through an episode and opens the app again, so that my place is proven to survive.
13. As the owner, I want that test to press play after the relaunch, so that playback is proven to carry on from my place.
14. As the owner, I want a test where one episode ends and the next in the queue starts, so that the queue is proven to move on in native code.
15. As the owner, I want that test to see the ended episode marked played and gone from the queue, so that the stored listening changes are proven to reach the screens.
16. As the owner, I want the same with the app in the background, so that native code is proven not to wait for JavaScript (ADR 2).
17. As the owner, I want a test that downloads an episode and sees it shown as downloaded, so that the downloader is proven to write a file.
18. As the owner, I want a test that plays a downloaded episode with the audio server stopped, so that the stored copy is proven to be played in place of the stream.
19. As the owner, I want the audio server to say that the file was not asked for again, so that the stored copy is proven to be what played.
20. As the owner, I want a test that quits and finds the download still there, so that downloads are proven to outlast the app.
21. As the owner, I want a test that removes a download, so that the file is proven to go.
22. As the owner, I want a test that presses play with the audio server stopped, so that the failure message is proven to reach the screen.
23. As the owner, I want that test to start the server again and see the episode play, so that recovery is proven to work end to end.
24. As the owner, I want a test that opens the playback log after playing, so that native lines are proven to reach it.
25. As the owner, I want a test that reads how the last run ended after a quit, so that the run history is proven on a real relaunch.
26. As the owner, I want the tests to need no secret, so that they run on every pull request, a fork's included.
27. As the owner, I want the tests to touch nothing in AWS, so that they can never change my library or cost money.
28. As the owner, I want the tests to fetch no real podcast, so that a publisher's server can't fail my build.
29. As the owner, I want each test to start from an app with nothing stored, so that one test can't break the next.
30. As the owner, I want a failed run to leave screenshots, so that I can see what the app showed.
31. As the owner, I want a failed run to leave the playback log, so that the cause can be read as it would be from my phone.
32. As the owner, I want a failed run to leave the audio server's record, so that a network fault can be told from an app fault.
33. As the owner, I want the job to finish in about 15 minutes, so that it doesn't hold up a pull request much longer than the compile does.
34. As the owner, I want a test that fails once and passes when run again to be reported, so that a flaky test is fixed and not ignored.
35. As the owner, I want nothing made for the tests to reach a TestFlight build, so that the app on my phone holds no stand-in and no way to wipe itself.
36. As the owner, I want a check that fails the build if a stand-in is in the release web code, so that that promise doesn't rest on care.
37. As the owner, I want a check that the released app allows no plain http, so that the test build's exception can't leak.
38. As the owner, I want the phone checks kept for what a simulator can't show, so that a green run is never taken for proof of the lock screen.
39. As the owner, I want the notes to say which behaviours the simulator covers, so that a phone check asks me only for the rest.
40. As an agent working a ticket, I want to add a flow without editing the Xcode project by hand, so that a new test costs one file.
41. As an agent working a ticket, I want the flows to read like the client tests, by role and name, so that I can write one without a Mac.
42. As an agent working a ticket, I want to choose what the library holds when a flow starts, so that each flow sets up only what it needs.
43. As an agent working a ticket, I want to stop and start the audio server from a flow, so that failures can be made on purpose.
44. As an agent working a ticket, I want the notes to say how to add a flow and how to read a failure, so that I don't spend a cloud build finding out.
45. As an agent adding a part to the native bridge, I want the notes to say that it needs a flow, so that new Swift doesn't go untested.

## Implementation Decisions

### What is run

- **The real app, built for the simulator.** The same shell, the same Swift and the same Capacitor bridge as a signed build, in the Release configuration. Only the backend and the audio files are stood in for.
- **Driven by Apple's UI tests.** A new UI test target and a shared scheme of its own, beside the two there are. It starts, quits and reopens the app, sends it to the background, taps with real touches, and reads the web view through accessibility. The screens already carry the roles and names that the client tests find things by.
- **The target takes its files from a folder**, so that a new test file needs no edit to the project. If the project's format can't do that on this Xcode, list the files as the unit tests are, and say so in the notes.
- **A small helper keeps the flows readable**: find by role and name, wait until something shows, open the library, open an episode's actions. It mirrors the client tests' helper of the same kind. Flows don't use raw queries.

### The stand-in backend

- **The seam is the one there is**: the assembly that puts the iPhone app's services together is given a native bridge and a backend. The client tests give it a stand-in bridge and a stand-in backend. `npm run dev` gives it a stand-in bridge and the real backend. The simulator build gives it **the real bridge and a stand-in backend**. No new seam in the app.
- **A second build of the web code**, for the simulator only, whose entry puts the services together that way. The one release build is unchanged.
- **Data is the stand-in data service the client tests use**, running in the page. It starts from a named library, and keeps what is saved to it in web storage, so that a relaunch finds the listening states, the queue and the subscriptions as they were left.
- **Sign-in is Amplify's own code**, over the stand-in Cognito that the session tests use, answering in the page. So tokens are stored through the real tokens plugin, in the simulator's keychain. The stand-in Cognito is made usable outside the test runner.
- **Artwork in the named libraries is inlined**, so the page asks the network for nothing.
- **The stand-in backend holds no test controls reached from the screen.** A flow sets things up by choosing a library and by using the app.

### Telling the app how to start

- A flow starts the app with **launch settings**: which library, where the audio server is, and whether to start with nothing stored.
- **Swift compiled only for the simulator** reads them, hands them to the page before it loads, and, when asked for a fresh start, deletes everything the app stores before the window opens: the keychain item, the downloads and their records, the stored listening changes, the playback log and run history, and the web view's storage.
- That Swift is inside a condition that is true only when compiling for a simulator. **A build for a phone doesn't contain it**, so no signed build can.
- A relaunch inside a flow asks for no fresh start, and finds everything as it was.
- Anything new that the app stores must be added to the fresh start. The notes say so.

### The audio stand-in

- **A small server on the runner** serves the audio files, with byte ranges. The files are tones made on the runner, a few seconds to a minute long, so that an episode can end inside a test. No third party's audio.
- **It takes orders over HTTP** from a flow: stop answering, answer again. **It says what was asked of it**: which files, and which ranges.
- The simulator shares the runner's network, so the app and the tests reach it at the runner's own address.
- **Plain http to it is allowed in the simulator build alone**, by a change the job makes to its own checkout, limited to local addresses. The committed app settings never have it.

### The job

- A new job in the pull-request iPhone workflow, beside the compile and the Swift unit tests. No secret and no environment.
- The web job hands over a second set of synced files, built for the simulator.
- It starts an iOS 27.0 or 27.2 simulator (27.1 has only the iPhone Duo on this image), builds for testing, and runs the tests.
- **A failed test is run once more.** A test that passes the second time passes the job, and is named in the job's summary as flaky.
- On failure it keeps the result bundle with its screenshots, the app's data folder from the simulator, which holds the native log's file, and the audio server's record.
- Like the unit tests' job, it fails if no test ran.
- The job stops at 30 minutes. The aim is about 15: the earlier run took 11 to 13, mostly starting the simulator.
- If the unsigned simulator build can't use the keychain, the job signs it ad hoc, which needs no secret.

### The flows

Nine, each starting fresh:

1. Sign in, and see the library.
2. Quit and reopen still signed in. Sign out, quit, and reopen on the sign-in screen.
3. Play, pause, skip, and play faster, each read from the position on the screen.
4. Quit part-way through, reopen, see the place, and play on from it.
5. An episode ends, the next in the queue starts, and the first is played and out of the queue.
6. The same with the app in the background, read on return.
7. Download, stop the audio server, and play the stored copy. Quit and find it still downloaded. Remove it.
8. Play with the audio server stopped, see the failure, start the server, and see it play.
9. Read the playback log's native lines, and how the last run ended after a quit.

Positions and speeds are checked within wide limits, as real audio is not exact.

### Keeping it out of the app I install

- The check on what the release build holds also names the stand-in backend, the stand-in Cognito and the simulator entry: none may be in it.
- The check on the compiled app also says that it allows no plain http.

### Notes

- A new note beside the other iPhone notes: how the simulator build differs, how to add a flow, how to choose a library, what the fresh start deletes, how to read a failure, and what a simulator can't show.
- The note on adding to the native bridge gains a step: a new part gets a flow, or a line in an existing one.
- The phone-checks note says which behaviours the simulator now covers.
- The README's table of workflows gains the job.

## Testing Decisions

### What makes a good test here

- A flow uses the app as the listener does, and asserts on what the screen says. It does not read the app's files, call the bridge, or look inside the page.
- The one other thing a flow may read is what left the device: the audio server's record of what was asked of it.
- A flow checks that a thing works end to end, once. Every case and edge stays in the client tests and the Swift unit tests, which are faster and exact. A flow that repeats a client test case by case is in the wrong place.
- A flow never waits a fixed time for something to show. It waits until it shows, up to a limit.
- A passing flow says that the code path works. It does not say that iOS allows it on a locked phone.

### What is tested

- **The app in the simulator**, by the nine flows.
- **The stand-in data service keeping what is saved**: in the client tests, by building it twice over the same storage.
- **The stand-in Cognito outside the test runner**: the session tests keep passing over it unchanged.
- **The audio server**: in the builds' tests, over real HTTP on the runner's own address: byte ranges, stopping, starting, and its record.
- **The two guards**: the check on the release build, and the check on the compiled app.
- The simulator-only Swift is proven by the flows themselves: flow 1 fails if the fresh start or the launch settings don't work.

### Prior art

- The client tests of playback, the queue, downloads and the session: the same behaviours, over the stand-in bridge. Each flow has one of these as its model.
- The client tests' helper for finding and tapping by role and name: the model for the flows' helper.
- The Swift unit tests' job: a scheme of its own, and a count of the tests that ran.
- Ticket 02's simulator run (commit 7788c48, since removed): the audio server with byte ranges, tones made on the runner, plain http for that build alone, and choosing a simulator that isn't the iPhone Duo.
- The check that `npm run dev`'s stand-in bridge is in no build: the model for the new guard.

## Out of Scope

- **Anything against real AWS.** No test backend, no test account, no secret. Whether the client and the deployed API agree is a separate gap. A test from Node against a sandbox would close it more cheaply than a simulator, and would be its own spec.
- **The lock screen, interruptions, lost output, and listening while locked.** A simulator can't show them. The phone checks stay.
- **The network being off.** The simulator's network can't be turned off from a test. Stopping the audio server is a server that can't be reached, which is not the same to iOS, so the "network at fault" path of recovery is not reached.
- **Embedded chapters, published chapters and transcripts** in a flow. They need made-up files of other kinds, and are covered by the client and Swift unit tests.
- **Feeds**: subscribing, refreshing, search, the directory, a podcast preview. They are the backend's work, which is stood in for here.
- **Comparing screenshots.** Screenshots are kept to read after a failure only.
- **A real iPhone in a device farm.**
- **Running the flows before a signed build.** They ran on the pull request.
- **Running the same flows over the stand-in bridge too.** See "Further Notes".
- **Any change to what the app does.**

## Order of work

Each ticket leaves the checks green and the iPhone app unchanged.

| Ticket | What | Flows | Blocked by |
| --- | --- | --- | --- |
| 01 | The app opens in a simulator on every pull request | the sign-in screen shows | none |
| 02 | The stand-in backend runs in a page and keeps what is saved | none | none |
| 03 | An audio server for the runner | none | none |
| 04 | A flow starts fresh, signs in, and stays signed in | 1, 2 | 01, 02 |
| 05 | Playing, and the place kept over a quit | 3, 4 | 03, 04 |
| 06 | The queue moves on, in front and in the background | 5, 6 | 05 |
| 07 | Downloads, and a server that stops | 7, 8 | 05 |
| 08 | The playback log, and what the simulator covers | 9 | 06, 07 |

- **01, 02 and 03 can start at once, side by side.** 02 and 03 need no simulator: they are proven by `npm run check`. They are wanted whichever way the simulator is driven, so they don't wait for 01's proof.
- **01 proves everything under "Not yet proven".** If a UI test can't read the web view, it stops, and this spec is revised before 04.
- 06 and 07 can go side by side.
- None needs the owner, apart from merging. No ticket needs a secret, AWS or the phone.

## Further Notes

### Not yet proven

Ticket 1 proves these on the `xcode-27` runner, and records what it finds in the notes:

- That a UI test can read and tap the web view's content by role and name on an iOS 27 simulator. Capacitor apps have long been tested this way, but it has not been tried here.
- That a UI test target builds and runs there without signing.
- That a test, and the app, reach a server on the runner's own address.
- That the simulator's keychain works for the unsigned build, or for one signed ad hoc.
- That the target can take its files from a folder.
- How long the job takes.

If a UI test can't read the web view, the fallback is ticket 02's way: a script in the page that presses the buttons, and a script on the runner that starts and ends the app. That is a different design, so the spec is revised first.

### What a simulator measured before

From ticket 02's run on iOS 27.0: the player moved on to the next remote item by itself with another app in front, played at 3x and 0.5x, and kept its native records and web storage when the app was ended. None of iOS 27's audio session notifications arrived.

### Cost

The repository is public and `xcode-27` is a standard runner, so the minutes are free. The job roughly doubles the Mac time of a pull request.

### Decided without discussion

- **Apple's UI tests, not a script in the page.** They give real touches, launch and relaunch, the background, screenshots and a second run of a failed test. The cost is that flows are Swift, written without a Mac, so each try is a cloud run. The flows are few for that reason.
- **A stand-in backend in the page, not a stand-in for AWS on the network.** The data service talks to AppSync over GraphQL and a socket. Standing in for that would be a second backend to keep right.
- **Amplify's real sign-in, but stand-in data.** The keychain is where a fault costs most, and the stand-in Cognito already exists.
- **Simulator-only Swift for the fresh start**, not erasing the simulator between tests, which takes minutes each time.
- **One more run of a failed test, and no more.** A flow that needs more is wrong.
- **The breakdown into eight tickets**, and their order, were not put to the owner.
- **The stand-in backend and the audio server are tickets of their own, before any flow uses them.** They are the only parts that can be built and proven without a cloud run, so they are kept out of the tickets that pay for one.
- **The audio server, when stopped, takes a connection and closes it**, so that it can still record what was asked of it.
- **On failure the job keeps the app's whole data folder**, not the log as Settings shows it. Part of that log is in the web view's storage, which a failing test can't be relied on to copy out.
- **Not sharing flows with the client tests.** Writing each flow once, to run over the stand-in bridge locally and the real one in the simulator, would show drift directly and let a flow be tried without a cloud run. It needs the flows in TypeScript, which Apple's UI tests are not. Worth a look if the Swift flows prove too slow to write.

## Comments
