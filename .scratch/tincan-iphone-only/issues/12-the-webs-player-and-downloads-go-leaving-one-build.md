# 12: The web's player and downloads go, leaving one build

**What to build:** The rest of the web app's own code is deleted: its player, its downloads, the place the app kept for it, its playback log, its half of the entry point, and every test and stand-in that exists only for those. There is one client build, which is the iPhone app's, and the boundary between the screens and the device names only what the iPhone app has. The iPhone app is unchanged. (Spec: "What goes", "The boundary … keeps its shape and loses members", "One build"; stories 1 to 4, 19, 28, 36, 37.)

**Blocked by:** 09, 10, 11

**Status:** done

**Read first:** the spec's "Implementation Decisions" and "Testing Decisions"; `src/services.ts`, all of it; `src/main.tsx`; `src/player.ts`, `src/downloads.ts` and `src/playbackLog.ts`, each of which holds a few things the iPhone app uses among much that it doesn't; `src/test/fakes.ts`; `vite.config.ts`, `package.json`, `amplify.yml` and the workflows, for every place a build is named.

**Before deleting anything**, list in the pull request every test still built the web's way. Each must be one that dies with the web's code. One that isn't goes back to the rule of tickets 04, 05 and 09: move it, or name the iPhone test that covers it.

- [x] Gone from the client: the web's player and its engine, its link to the browser's media controls, the audio-session claim, the web's downloads, the browser file storage and its worker, the screen hold, the storage-persistence request, the kept place and its reading at launch, the recording of the audio element's events and of how the last run ended, and the web's half of the entry point
- [x] What the iPhone app uses from those same modules stays and behaves as before: the player's and downloads' hooks for the screens, the small helpers about download states, and what the iPhone's log takes from the playback log
- [x] The boundary keeps its five parts. Removed from it: the player saying whether it keeps the place, the browser-only device with its files, fetch, screen hold and persistence, and the descriptions of the audio element and the browser's media controls. Download staging is left for ticket 13
- [x] A download state or message that only the web's downloads could produce is removed only where the types or a test show that no iPhone path produces it. Where that isn't certain it stays, and the pull request lists what stayed and why
- [x] The tests that die with the web's code are deleted, with the suites that hold nothing else: media controls, download fallback, the web's playback log, the audio session, the browser file storage, and what is left of background, downloads, signing back in, playback, queue, listening, last episode, offline and show notes' early seeks
- [x] The web's way of building the app in a test is gone, with the fake audio element, media controls, file storage and network, and the parts of the fake device that only they used. No test names any of them
- [x] There is one client build. The build-time switch that says which client this is goes, with the constant that read it. The scripts and workflows name one build, and still sync it into the native project as now
- [x] CI and the deploy each build the client once
- [x] The builds test asserts what the one build leaves on disk: no service worker, no manifest, none of the browser look at the screens, and the configuration present. What it asserted about a second build is gone
- [x] `npm run dev` still opens the look at the screens from ticket 10
- [x] Modules and suites keep their names. Nothing is merged or reshaped beyond what deleting needs
- [x] The README no longer describes the web's player or downloads ("In the background", and the web's parts of "Offline" and "Tests"). The iPhone notes on keeping the web build unchanged are corrected
- [x] The pull request states the number of tests and the lines of client code and tests, before and after
- [x] `npm run check` is green, and so are the pull request's iPhone compile and Swift test jobs

## Comments

- **Tests built the web's way, before deleting** (68 run, 67 named; one runs twice): Playback 3, Queue 5, Listening 1, Downloads 10, Last episode 1, Offline 2, Show notes 2, Signing back in 15, Background 28, as ticket 09's notes listed. Each tests only the web's player, downloads, kept place or media controls, so all die with that code. None moved. Whole suites gone: media controls (26), download fallback (9), audio session (3), file storage (8), the web's playback log (22).
- **Tests**: 1101 before, 965 after (−136: 68 above, 68 in the whole suites). The builds test stays at 8: its two web-build cases went, and it gained "is built with the configuration" and "has none of the web app's player or downloads".
- **Lines** (client, `src/`): code 13,816 → 11,561; tests 18,720 → 15,499.
- **One build**: `npm run build` is `tsc -b && vite build`, into `dist-iphone/` as before, so `capacitor.config.json` and the native project are unchanged. `build:iphone` and `preview` (the web app's) are gone; `sync:iphone` runs `build`; `dev` is `vite`. CI and the deploy each run `npm run build` once, and the builds test builds once in a temporary folder.
- **The iPhone build, compared**: the same files but for the file storage worker, which is gone. `index.html` and the styles are the same but for script names. The scripts lost the web's player, downloads, media controls, audio-session claim, file storage, screen hold and kept place, none of which could run there but all of which the old switch left in. Amplify's sign-in and data code, `amplifyServices.ts` and `device.ts` moved from the entry chunk into the `iphoneServices` chunk that the entry loads at once after configuring Amplify: only the web's half of the entry imported them directly. Total scripts 647 kB → 628 kB.
- **Stayed**: every download state and failure. Native code reports `unavailable`, `noSpace`, `other`, `interrupted` and `lost`. `notPrepared` and `preparing` are the download fallback's, for ticket 13. `PlaybackLog.loaded` stays: the iPhone's player tells its log.
- **Gone beyond the list**: `createPlaybackLog` (the web's log; the iPhone's is `iphoneLog.ts`), so `browserDevice()` and `FakeDevice` no longer make a log, and `assembleIphoneServices` takes a device without one. `isDownloadRecord`: only the web's downloads wrote `download:` records, so signing out keeps only the theme. Two iPhone tests that used `createPlaybackLog` now write the old stored form directly (`IphonePlaybackLog`) or record into a plain list (`latestLog`). Two preview tests no longer seed or check the kept place.

- **2026-12-07, code review fixes (`ticket/09-13-review-fixes`).** Four tests deleted here as dying with the web's code tested code that the iPhone still runs, so they were restored onto `fakeIphoneServices`:
  - Offline, "when one reported late, at launch, was made before another still waiting": "keeps the later one, if both changed the same thing" and "keeps both, if they changed different things". The late one is a place that native code stored and the app never took. In the first, the later one is "Mark unplayed", which the app makes itself: a later place made by native code is given again at the same launch, so it would hide the fault.
  - Signing back in, "a download, after signing out and back in": "no longer says that it failed" (native code refuses to start it) and "has its files deleted if unsubscribing from its podcast only finishes once signed out".

- **2026-12-07, phone check after run 2 (#133) merged.** Passed, on TestFlight build 1.0 (25.1) from `80a07f1`: the owner was still signed in, and the Latest list loaded. This was the check that Amplify's sign-in and data code, which now loads in the `iphoneServices` chunk after `Amplify.configure`, works on a device. Recorded by ticket 15.
