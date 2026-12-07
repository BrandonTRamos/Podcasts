# 10: `npm run dev` is a look at the iPhone app's screens

**What to build:** `npm run dev` opens the iPhone app's page in a desktop browser, so a change to a screen or a style can be seen without a build on the phone. It signs in to the sandbox and shows the real library. It plays nothing and downloads nothing: the native bridge behind it is the stand-in that the tests use. It replaces running the web app locally, which ticket 12 then removes. (Spec: "Looking at the screens in a browser"; stories 29, 38.)

**Blocked by:** 08

**Status:** done

**Read first:** the spec's "Looking at the screens in a browser"; `src/main.tsx`, `src/iphoneServices.ts` and `src/iphoneAssembly.ts`; `src/test/fakeNativeBridge.ts` and the stand-ins it is made of; `scripts/iphone/clientBuilds.test.ts`, which asserts what a build leaves on disk.

**The limit:** this must need no more than an entry point and the existing stand-ins. If it needs a second player, a second way of downloading or anything like one, stop: drop the browser look, remove the script and its README section in this ticket instead, and say so in the pull request. Ticket 12 is not held up either way.

- [x] With the sandbox deployed, `npm run dev` opens the iPhone app's page in a desktop browser: sign in, and the library, search, a podcast, an episode's show notes and settings all show
- [x] The app behind it is put together as the iPhone app is, over the stand-in native bridge, with the real sign-in and data against the sandbox
- [x] Pressing play shows the player's screens and never makes a sound. Nothing is downloaded. Neither is an error
- [x] Staying signed in through a reload is not required
- [x] None of this is in the build that ships: a builds test fails if the stand-in bridge or the dev entry is found in it
- [x] No stand-in gains behaviour that only the browser look needs, unless a test uses it too
- [x] The README's "Run the app locally" says what this is and what it can't do
- [x] Checked by running it against the sandbox, with the AWS credentials on this machine. What was opened and seen is in this ticket's Comments. If the credentials don't work, ask the owner, by "Guiding the owner"
- [x] `npm run check` is green

## Comments

**2026-12-07, the check against the sandbox.** Within the limit: an entry point (`src/lookAtTheScreens.ts`, which gives `iphoneServices` a `FakeNativeBridge`) and a branch in `src/main.tsx` taken only in development. `npm run dev` is now `vite --mode iphone`, so it serves the iPhone app's page. No stand-in changed.

The sandbox was a deploy behind `main` (no show descriptions, no podcast preview), so it was deployed again from this branch with `npx ampx sandbox --once`, using the AWS credentials on this machine. Its library was empty. A user made for the check in the sandbox's user pool (`admin-create-user`, deleted afterwards) signed in; every signed-in account sees the same library. Driven with headless Chromium (Playwright) at an iPhone's size, against `npm run dev`:

- Sign-in: the real Cognito sign-in. Then Latest ("No episodes yet") and Library ("No podcasts yet").
- Search: top shows listed from the backend. Subscribed to The Daily, which stays in the sandbox's library.
- Library: "1 podcast", The Daily with 1 new episode. The podcast: its description, category, last refreshed, the episode list.
- An episode's show notes, with Notes and Links.
- Play: the mini player and now playing (0:00 of 29:23, Pause, "Loading", skip, speed, queue). The page has no `<audio>` or `<video>`, and no request went to a media host.
- Download: the episode screen and the Downloads tab show it in progress, with Cancel. Nothing was fetched: the only requests that left the page were to Cognito, AppSync and the artwork's host.
- Settings: Appearance and Playback log.
- Reloading shows the sign-in screen, as expected.

The page's console showed no errors but one: a 404 for `/favicon.ico`, which the browser asks for itself, as the iPhone app's page has no icon.

The builds test was seen to fail when the development branch was forced on: it listed the six `src/test/fakeNative*.ts` files in the iPhone app's build.
