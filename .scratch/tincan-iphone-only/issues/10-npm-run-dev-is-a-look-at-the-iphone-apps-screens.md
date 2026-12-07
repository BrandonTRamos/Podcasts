# 10: `npm run dev` is a look at the iPhone app's screens

**What to build:** `npm run dev` opens the iPhone app's page in a desktop browser, so a change to a screen or a style can be seen without a build on the phone. It signs in to the sandbox and shows the real library. It plays nothing and downloads nothing: the native bridge behind it is the stand-in that the tests use. It replaces running the web app locally, which ticket 12 then removes. (Spec: "Looking at the screens in a browser"; stories 29, 38.)

**Blocked by:** 08

**Status:** ready-for-agent

**Read first:** the spec's "Looking at the screens in a browser"; `src/main.tsx`, `src/iphoneServices.ts` and `src/iphoneAssembly.ts`; `src/test/fakeNativeBridge.ts` and the stand-ins it is made of; `scripts/iphone/clientBuilds.test.ts`, which asserts what a build leaves on disk.

**The limit:** this must need no more than an entry point and the existing stand-ins. If it needs a second player, a second way of downloading or anything like one, stop: drop the browser look, remove the script and its README section in this ticket instead, and say so in the pull request. Ticket 12 is not held up either way.

- [ ] With the sandbox deployed, `npm run dev` opens the iPhone app's page in a desktop browser: sign in, and the library, search, a podcast, an episode's show notes and settings all show
- [ ] The app behind it is put together as the iPhone app is, over the stand-in native bridge, with the real sign-in and data against the sandbox
- [ ] Pressing play shows the player's screens and never makes a sound. Nothing is downloaded. Neither is an error
- [ ] Staying signed in through a reload is not required
- [ ] None of this is in the build that ships: a builds test fails if the stand-in bridge or the dev entry is found in it
- [ ] No stand-in gains behaviour that only the browser look needs, unless a test uses it too
- [ ] The README's "Run the app locally" says what this is and what it can't do
- [ ] Checked by running it against the sandbox, with the AWS credentials on this machine. What was opened and seen is in this ticket's Comments. If the credentials don't work, ask the owner, by "Guiding the owner"
- [ ] `npm run check` is green
