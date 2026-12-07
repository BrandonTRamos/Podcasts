# 07: The web app is retired, and signed builds read a published configuration

**What to build:** The web app's address stops serving the web app. It shows a short page saying that TinCan is now the iPhone app, and that page clears what the web app left in the browser. Beside it, the deploy publishes production's configuration and a marker, and a signed iPhone build takes its configuration from that file, with no web app to read or build. The backend still deploys by a merge to `main`. **Merging this is what retires the web app.** (Spec: "Hosting stays, and publishes a small static site" and "Signed iPhone builds read the configuration file"; stories 9 to 18, 31, 32.)

**Blocked by:** 03, 04, 05, 06

**Status:** ready-for-agent

**Read first:** the spec, all of it, and above all "Further Notes" on the iPhone app becoming the only way to listen; `docs/iphone/builds-and-signing.md`; `amplify.yml`; `scripts/iphone/fetchProductionOutputs.ts`, `scripts/iphone/deployed.ts` and their tests; `.github/workflows/iphone-web.yml` and `iphone-release.yml`; `src/appShell.ts`, for how the old service worker asks for a page; `docs/adr/0002-iphone-app-is-a-shell-with-our-own-native-audio.md`.

Hosting's change and the signed build's change must be in this one pull request. The hosting configuration is a backend input, so the signed build that this merge starts waits until production is this commit, and then finds the new marker.

- [ ] The deploy publishes exactly three things: the retirement page, production's configuration as the file the backend deploy wrote, and the deploy marker. It builds no client for publishing
- [ ] The retirement page says that TinCan is now the iPhone app. It loads nothing from anywhere else
- [ ] On opening, the page clears what the web app left in that browser: the service worker's registration, the stored app shell, the stored downloads and the local records, sign-in included. It does so without failing where any of those is missing or can't be reached
- [ ] The marker says which commit is deployed and the SHA-256 of the configuration file published with it. Failing to write it still never stops the deploy
- [ ] The deploy's checks, its trial build and the backend deploy are unchanged, and still run before anything is published
- [ ] A signed build reads the marker, requires that the deployed commit, this commit and every commit between have the same backend inputs, fetches the configuration, requires its hash to be the marker's, and only then writes it. The list of backend inputs is unchanged
- [ ] A signed build still fails, writing nothing, when the address can't be read, the marker doesn't say which commit is deployed, the backend differs, the hash differs, or the configuration file is already here
- [ ] A signed build that doesn't wait for this commit still gets the configuration, from the published file
- [ ] Gone: reading the configuration back out of a built script, and building the web app to compare its page with the live one, with their tests
- [ ] Tests, against temporary git repositories and a made-up live site as now: the marker read strictly, the backend unchanged between commits, and the configuration's hash matching the marker's, with a mismatch refused
- [ ] A test asserts what the deploy publishes: those three things and nothing else
- [ ] The web app's code, its build and its tests are otherwise untouched. Tickets 09 to 12 remove them
- [ ] A new decision record says that the web app and the installed web app are retired and the iPhone app is the only client, with the reasons and what was given up. It notes that decision 2 stands, and that its "same built files as the web app" is out of date
- [ ] The glossary marks the web app as retired
- [ ] The README's "Pipeline" and the iPhone notes on builds describe the new deploy and how a signed build gets its configuration
- [ ] The pull request says plainly what merging does: the web app stops being served; a browser that opens the address has TinCan's stored downloads and sign-in cleared; the iPhone app becomes the only way to listen; undoing it is one revert and a deploy, which does not bring back what a browser cleared
- [ ] `npm run check` is green
