# 07: The web app is retired, and signed builds read a published configuration

**What to build:** The web app's address stops serving the web app. It shows a short page saying that TinCan is now the iPhone app, and that page clears what the web app left in the browser. Beside it, the deploy publishes production's configuration and a marker, and a signed iPhone build takes its configuration from that file, with no web app to read or build. The backend still deploys by a merge to `main`. **Merging this is what retires the web app.** (Spec: "Hosting stays, and publishes a small static site" and "Signed iPhone builds read the configuration file"; stories 9 to 18, 31, 32.)

**Blocked by:** 03, 04, 05, 06

**Status:** done

**Read first:** the spec, all of it, and above all "Further Notes" on the iPhone app becoming the only way to listen; `docs/iphone/builds-and-signing.md`; `amplify.yml`; `scripts/iphone/fetchProductionOutputs.ts`, `scripts/iphone/deployed.ts` and their tests; `.github/workflows/iphone-web.yml` and `iphone-release.yml`; `src/appShell.ts`, for how the old service worker asks for a page; `docs/adr/0002-iphone-app-is-a-shell-with-our-own-native-audio.md`.

Hosting's change and the signed build's change must be in this one pull request. The hosting configuration is a backend input, so the signed build that this merge starts waits until production is this commit, and then finds the new marker.

- [x] The deploy publishes exactly three things: the retirement page, production's configuration as the file the backend deploy wrote, and the deploy marker. It builds no client for publishing
- [x] The retirement page says that TinCan is now the iPhone app. It loads nothing from anywhere else
- [x] On opening, the page clears what the web app left in that browser: the service worker's registration, the stored app shell, the stored downloads and the local records, sign-in included. It does so without failing where any of those is missing or can't be reached
- [x] The marker says which commit is deployed and the SHA-256 of the configuration file published with it. Failing to write it still never stops the deploy
- [x] The deploy's checks, its trial build and the backend deploy are unchanged, and still run before anything is published
- [x] A signed build reads the marker, requires that the deployed commit, this commit and every commit between have the same backend inputs, fetches the configuration, requires its hash to be the marker's, and only then writes it. The list of backend inputs is unchanged
- [x] A signed build still fails, writing nothing, when the address can't be read, the marker doesn't say which commit is deployed, the backend differs, the hash differs, or the configuration file is already here
- [x] A signed build that doesn't wait for this commit still gets the configuration, from the published file
- [x] Gone: reading the configuration back out of a built script, and building the web app to compare its page with the live one, with their tests
- [x] Tests, against temporary git repositories and a made-up live site as now: the marker read strictly, the backend unchanged between commits, and the configuration's hash matching the marker's, with a mismatch refused
- [x] A test asserts what the deploy publishes: those three things and nothing else
- [x] The web app's code, its build and its tests are otherwise untouched. Tickets 09 to 12 remove them
- [x] A new decision record says that the web app and the installed web app are retired and the iPhone app is the only client, with the reasons and what was given up. It notes that decision 2 stands, and that its "same built files as the web app" is out of date
- [x] The glossary marks the web app as retired
- [x] The README's "Pipeline" and the iPhone notes on builds describe the new deploy and how a signed build gets its configuration
- [x] The pull request says plainly what merging does: the web app stops being served; a browser that opens the address has TinCan's stored downloads and sign-in cleared; the iPhone app becomes the only way to listen; undoing it is one revert and a deploy, which does not bring back what a browser cleared
- [x] `npm run check` is green

## Comments

**2026-12-07, implementation.**

- **What is published**: `amplify.yml`'s frontend phase copies `site/index.html` and `amplify_outputs.json` into `published/`, writes the marker there, and publishes that folder. Its backend phase is unchanged. `scripts/publishedSite.test.ts` runs those commands, as the file has them, in a temporary repository and asserts the three files and nothing else, the marker's commit and hash (a literal from `sha256sum`), and that a marker that can't be written stops nothing.
- **The retirement page** is one file with its style and script inline. Each store is cleared on its own: service worker registrations, Cache Storage, the origin private file system (the downloads), `localStorage` (local records and the Cognito tokens), `sessionStorage` and every IndexedDB database. One that is missing or refused is passed over. A test runs the page's script in a browser where every store is missing or refuses, and asserts that it fails at nothing. Whether it clears is not tested in a made-up browser (spec, "Testing Decisions"). It was also loaded in jsdom by hand, with every store present (all cleared, no error) and every store missing or throwing (no error). The real check is in the owner's browser, after the deploy (ticket 08).
- **Signed builds**: `scripts/iphone/deployed.ts` reads the marker strictly, requires the same backend at every commit between, fetches `amplify_outputs.json`, requires its SHA-256 to be the marker's and that it is a configuration, and gives back the file's text, which is written as it was fetched. Without `--this-commit`, the published file is taken as it is, if it is a configuration. `BACKEND_INPUTS` is unchanged. `productionOutputs.ts` (reading the configuration out of a built script) and the page comparison are gone, with their tests.
- **Kept, against the spec's wording**: `scripts/iphone/buildClient.ts`, "the helper that builds the client in a given mode". `clientBuilds.test.ts` still uses it to test both builds, and the ticket keeps the web app's build and tests untouched. Ticket 12, which leaves one build, can drop the mode.
- **Tests**: 1177 before, 1183 after. Gone: 3 in `productionOutputs.test.ts`, and "when building the web app from this commit gives another page". Rewritten: the mixed-deploys test (now the configuration's hash) and the deploy-marker test (its failure half moved to `publishedSite.test.ts`). New: 7 in `publishedSite.test.ts`; in `deployed.test.ts`, a configuration that isn't published, a marker the deploy couldn't complete, and two for a build that doesn't wait.
- **Docs**: ADR 3; the glossary; README's intro, "Pipeline" and "Builds"; `docs/iphone/builds-and-signing.md` ("Production's configuration", with what was true before kept as history) and one line of `native-audio.md`.
- **Only a deploy proves**: that Amplify publishes `published/` as configured, with nothing left from the web app's last deploy; what a missing path answers now; that the signed build started by this merge waits for the deploy and then passes; and that the page clears a real browser.
