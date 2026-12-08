# 04: A flow starts fresh, signs in, and stays signed in

**What to build:** In the simulator, a flow starts the app with nothing stored and a library of its choosing, signs in through Amplify's own code, and sees that library. A second flow quits the app and opens it still signed in, then signs out, quits, and opens it on the sign-in screen. That is the real keychain, through the real tokens plugin, for the first time without the owner's phone. Every later flow starts the way these do. (Spec: "Telling the app how to start", "The stand-in backend", flows 1 and 2; stories 5, 6, 7, 29, 35, 42.)

**Blocked by:** 01, 02

**Status:** done

**Read first:** the spec's "Telling the app how to start"; ticket 01's note and pull request, for what the simulator did and how a flow is written; ticket 02's pull request, for the backend it left; `docs/iphone/sign-in.md`, all of it: what is kept in the keychain, and why a keychain that can't be read is not being signed out; in `docs/iphone/capacitor-and-swift.md`, "Adding to the native bridge", for what outlasts the window; `docs/iphone/downloads.md`, `docs/iphone/listening-changes.md` and `docs/iphone/playback-log.md`, for everything the app stores and where.

- [x] A flow starts the app with launch settings: the library's name, the audio server's address, and whether to start with nothing stored
- [x] Swift that is compiled only for a simulator reads them and hands them to the page before it loads
- [x] Asked for a fresh start, that Swift deletes everything the app stores before the window opens: the keychain item, the downloads and their records, the stored listening changes, the playback log and the run history, and the web view's storage
- [x] A build for a phone doesn't contain that Swift. The check on the compiled app says that a marker of it is absent
- [x] The simulator's build of the web code uses ticket 02's backend, over the real native bridge, with the library the launch settings name
- [x] Flow 1: from a fresh start, the sign-in screen shows. The flow signs in, and sees the named library's shows
- [x] Flow 2: signed in, the flow quits the app and opens it without a fresh start. It is still signed in, with the library. It signs out, quits, opens it again, and sees the sign-in screen
- [x] Each flow asks for a fresh start when it begins, and the two pass in either order
- [x] If the unsigned build can't write to the simulator's keychain, the job signs it ad hoc, with no secret, and the note says so
- [x] The helper gains what later flows share: signing in, opening the library, quitting and reopening
- [x] The simulator note says what the launch settings are, how to add a named library, everything the fresh start deletes, and that anything new the app stores must be added to it
- [x] The sign-in note says what a simulator has now shown of the keychain, as a simulator's result and not a phone's
- [x] A flow that fails because the app is wrong is a finding: its cause is fixed or reported in the pull request, and the flow is not weakened
- [x] `npm run check` is green, and every iPhone job passes

## Comments

- 2026-12-08, PR #145: both flows passed on the first cloud run. The keychain was written, read after a quit, and emptied by signing out. The ad hoc signing is ticket 01's, kept. Each flow takes 1½ to 2 minutes, mostly UI tests' own work, and the job took 19 minutes, over the aim of 15: see "Found by ticket 04" in `docs/iphone/simulator.md`. No fault in the app was found.
