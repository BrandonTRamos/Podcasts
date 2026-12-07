# 12: The web's player and downloads go, leaving one build

**What to build:** The rest of the web app's own code is deleted: its player, its downloads, the place the app kept for it, its playback log, its half of the entry point, and every test and stand-in that exists only for those. There is one client build, which is the iPhone app's, and the boundary between the screens and the device names only what the iPhone app has. The iPhone app is unchanged. (Spec: "What goes", "The boundary … keeps its shape and loses members", "One build"; stories 1 to 4, 19, 28, 36, 37.)

**Blocked by:** 09, 10, 11

**Status:** ready-for-agent

**Read first:** the spec's "Implementation Decisions" and "Testing Decisions"; `src/services.ts`, all of it; `src/main.tsx`; `src/player.ts`, `src/downloads.ts` and `src/playbackLog.ts`, each of which holds a few things the iPhone app uses among much that it doesn't; `src/test/fakes.ts`; `vite.config.ts`, `package.json`, `amplify.yml` and the workflows, for every place a build is named.

**Before deleting anything**, list in the pull request every test still built the web's way. Each must be one that dies with the web's code. One that isn't goes back to the rule of tickets 04, 05 and 09: move it, or name the iPhone test that covers it.

- [ ] Gone from the client: the web's player and its engine, its link to the browser's media controls, the audio-session claim, the web's downloads, the browser file storage and its worker, the screen hold, the storage-persistence request, the kept place and its reading at launch, the recording of the audio element's events and of how the last run ended, and the web's half of the entry point
- [ ] What the iPhone app uses from those same modules stays and behaves as before: the player's and downloads' hooks for the screens, the small helpers about download states, and what the iPhone's log takes from the playback log
- [ ] The boundary keeps its five parts. Removed from it: the player saying whether it keeps the place, the browser-only device with its files, fetch, screen hold and persistence, and the descriptions of the audio element and the browser's media controls. Download staging is left for ticket 13
- [ ] A download state or message that only the web's downloads could produce is removed only where the types or a test show that no iPhone path produces it. Where that isn't certain it stays, and the pull request lists what stayed and why
- [ ] The tests that die with the web's code are deleted, with the suites that hold nothing else: media controls, download fallback, the web's playback log, the audio session, the browser file storage, and what is left of background, downloads, signing back in, playback, queue, listening, last episode, offline and show notes' early seeks
- [ ] The web's way of building the app in a test is gone, with the fake audio element, media controls, file storage and network, and the parts of the fake device that only they used. No test names any of them
- [ ] There is one client build. The build-time switch that says which client this is goes, with the constant that read it. The scripts and workflows name one build, and still sync it into the native project as now
- [ ] CI and the deploy each build the client once
- [ ] The builds test asserts what the one build leaves on disk: no service worker, no manifest, none of the browser look at the screens, and the configuration present. What it asserted about a second build is gone
- [ ] `npm run dev` still opens the look at the screens from ticket 10
- [ ] Modules and suites keep their names. Nothing is merged or reshaped beyond what deleting needs
- [ ] The README no longer describes the web's player or downloads ("In the background", and the web's parts of "Offline" and "Tests"). The iPhone notes on keeping the web build unchanged are corrected
- [ ] The pull request states the number of tests and the lines of client code and tests, before and after
- [ ] `npm run check` is green, and so are the pull request's iPhone compile and Swift test jobs
