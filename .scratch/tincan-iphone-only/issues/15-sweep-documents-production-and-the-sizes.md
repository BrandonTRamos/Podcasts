# 15: Sweep: documents, production and the sizes

**What to build:** The last pass. Every document describes only what exists, production is checked to hold no trace of the download fallback, the one ticket that can no longer happen is closed, and the size of the codebase before and after is reported. No code changes, unless the sweep finds something of the web app's that the earlier tickets missed. (Spec: "Documentation is corrected by the ticket that makes it wrong, with one sweep at the end"; stories 30, 31, 33 to 35, 40.)

**Blocked by:** 13, 14

**Status:** done

**Read first:** the spec, all of it; `README.md`; `CONTEXT.md`; `docs/iphone/README.md` and the notes it links; the pull requests of tickets 07, 11, 12, 13 and 14.

Uses the AWS credentials on this machine, read-only. If they don't work, ask the owner to run the command, by "Guiding the owner".

- [x] A search of the whole repo for the web app's pieces finds none outside the history of finished tickets and the decision records: the service worker, the manifest, the web's player and downloads, the browser file storage, the kept place, the update banner, download staging, and the build mode. Each hit is removed, or listed in Comments with why it stays
- [x] The glossary says that the web app and the installed web app are retired, and no entry sets one client against another. Entries the iPhone app still needs are unchanged
- [x] The README describes one client, one build, the deploy as it now is and the browser look at the screens. Its iPhone section is unchanged except where it named the web build
- [x] The iPhone notes are true: each passage that mentioned the web build, the staging bucket or how configuration is fetched is corrected. Nothing that identifies the Apple account is added
- [x] The first spec's ticket 17, the installed web app's manual check, is set to `wontfix`, with a comment that the installed web app and the web app are retired and its last check can't be made
- [x] The history of finished tickets is otherwise untouched
- [x] Production is ticket 13's commit or a later one, by the marker at the live address
- [x] In production, the staging function, table and bucket are gone, and the other functions are as they were. The listing, with no account id, is in Comments
- [x] The hourly refresh has run without error since ticket 13 deployed, by its CloudWatch invocations and errors
- [x] Comments hold a table of sizes before this feature and after it: lines of client production code, client tests and test support, backend production code, backend tests, Swift, and scripts and configuration; and the number of client and backend tests. "Before" is the commit before ticket 01
- [x] Comments say how the result compares with the spec's "Expected size", and name anything the spec expected to go that stayed, with the reason
- [x] Anything found that is more than a correction to a document becomes a new ticket in this feature. It is not fixed here
- [x] `npm run check` is green

## Comments

### 2026-12-07: the sweep

**The search.** The whole repo, outside `.scratch/` and `docs/adr/`, for the service worker, the manifest and home-screen icons, the web's player (audio element, media controls, audio session) and downloads, the browser file storage (OPFS, its worker), the screen hold and persistence request, the kept place, the update banner and new-version watch, download staging, and the build mode. No code of any of them is left. What a search still finds, and why it stays:

- `site/index.html` and `scripts/publishedSite.test.ts`: the retirement page clears the service worker, the stored shell, the file storage and the local records. That is its job (ADR 3).
- `scripts/iphone/clientBuilds.test.ts` and `scripts/iphone/check-app.sh`: they assert that the build has no service worker, manifest, icons, new-version watch, media controls, audio session, file storage or screen hold. Guards, kept as tickets 11 and 12 left them.
- `amplify.yml`'s comment that the web app is retired and no client is built to publish.
- `scripts/iphone/buildClient.ts`: the spec expected "the helper that builds the client in a given mode" to go. Its mode went in ticket 12. What is left builds the one client for the builds test.
- `src/device.ts`'s `browserDevice()`: what is left of it is local storage and the network's state, which the iPhone app's page uses. Modules keep their names.
- `src/iphoneLog.ts` reads lines in the form the web app's log stored them, which a phone may still hold from earlier builds.
- `src/test/nativePlayback.ts` says its helper reports in the terms the web's tests used for the audio element. That is where its shape came from, and it is still true.
- `docs/iphone/downloads.md`, "Downloads from earlier builds of the iPhone app": the web's downloads that builds before the iPhone app's ticket 13 left in OPFS on the owner's phone are still there, and deleting them is still the owner's choice. Corrected to say that the installed web app is retired and deleted.
- Two Swift comments: `QueuePlayer.swift` ("as on the web") and `UpcomingQueue.swift` ("That is what the web's player does."). Swift is out of the spec's scope beyond the two leftovers, and these are comments. Left for the next ticket that changes those files.
- Passages in the iPhone notes that say what was true of the web app, marked as history: `native-audio.md`'s "The web build" and its line on Safari's next button, `playback-log.md`'s line on `screens restored`, `capacitor-and-swift.md` on the shell's origin, and the history in `builds-and-signing.md`.
- `.github/workflows/iphone-web.yml`: "web" is the web code of the iPhone app. Workflows are not renamed.
- `package-lock.json` still has `@aws-sdk/client-s3` and `@aws-sdk/lib-storage`, as dev-only packages that Amplify's backend tooling brings (ticket 13).

Trivial dead references fixed here, as each is only a comment or a test's name: the comments in `src/Downloads.test.tsx`, `src/iphoneDownloads.ts`, `src/webAddresses.ts` and `scripts/iphone/deployed.test.ts` that compared with the web app; and three test names that said "as on the web" or "as many lines as the web app's" (`IphoneDownloads`, `IphoneFinished`, `IphonePlaybackLog`). No assertion changed. Tests: 957 before and after.

**Documents.**

- Glossary: the iPhone app is "the only client (ADR 3)"; the installed web app is "retired, as the web app is"; embedded chapters are read by the iPhone app's native code, without "only the iPhone app". Every other entry is unchanged.
- README: the iPhone app's bundled code no longer mentions "the live web app"; `.nvmrc` serves "the deploy's checks and the iPhone app's build of its web code"; rollbacks redeploy "the backend and the published site", not "frontend". The rest already described one client, one build, the deploy and the browser look (tickets 07 to 13).
- iPhone notes: `builds-and-signing.md` now has what ticket 08 saw (the configuration taken from the published file), what a missing file answers now, and the first build seen waiting (build 25.1 of `80a07f1`, which changed the backend, waited 6 minutes from 21:35:12Z to 21:41:13Z, then wrote the configuration and was uploaded) and a scheduled build (run 16, 2026-12-02). Present-tense comparisons with the web app made past or removed in `downloads.md`, `listening-changes.md`, `native-audio.md` and `sign-in.md`. Nothing about the Apple account added.
- The first spec's ticket 17 (`.scratch/tincan-podcast-app/issues/17-iphone-offline-check.md`, the installed web app's manual check, left `ready-for-human` for its days-later check) is `wontfix`, with a comment. The iPhone app spec's ticket 17 is a finished build ticket, not a manual check, and is untouched.
- Finished tickets: only ticket 12 of this feature gained a comment, the phone check after run 2 merged, as asked. Nothing else in them changed.

**Production**, read with the AWS CLI in us-east-1, read only, at 2026-12-07T22:35Z to 22:37Z. Names are shortened; no account id.

- Marker: `/deployed-commit.txt` names `80a07f1` (run 2's merge, #133, which holds ticket 13's `8faefa0`), with configuration SHA-256 `5c940c96…c1b8`. `/amplify_outputs.json` has that SHA-256. Amplify job 93, for `80a07f1`, succeeded, 21:34:20Z to 21:40:48Z.
- `/` is the retirement page. `/sw.js`, `/manifest.webmanifest`, `/assets/` and `/podcast/x/` answer 404, with the retirement page as the body.
- Functions starting `amplify-d1s9jkcv1hp6j9-`: subscribe, unsubscribe, ingest-feed, refresh-feeds, search-podcasts, search-episodes, keep-episode, published-chapters, transcript, top-podcasts, preview-podcast (all `nodejs24.x`, last changed 2026-12-05); two AmplifyBranchLinker and two TableManagerCustomProvider (Amplify's), CustomS3AutoDeleteObjects (`nodejs24.x`) and CustomCDKBucketDeployment (`python3.13`), the CDK's. No stage-download function. None was changed by the deploy of `80a07f1`.
- Tables: Category, Episode, EpisodeState, Podcast and SubscribeRequest (`<model>-<api>-NONE`). No DownloadStaging table. Its nested stack (`…amplifyDataDownloadStagingNestedStack…`) is `DELETE_COMPLETE`, at 21:39:28Z.
- Buckets with the app's id: the two Amplify keeps for the data API (`…amplifydataamplifycodege…`, `…modelintrospectionschema…`). No staging bucket. The only bucket in the account with "staging" in its name, `amplify-d1s1o84kp7i9ne-main-archivestaging…`, is tagged `amplify:app-id` `d1s1o84kp7i9ne`, another Amplify app, not TinCan (app `d1s9jkcv1hp6j9`).
- Schedules: refresh-feeds' alone. stage-download's hourly schedule is gone.
- Alarms: one for each of the 11 functions above that `defineFunction` makes, all `OK`. None for stage-download.

**The hourly refresh** (`cron(0 */1 * * ? *)`, enabled), from CloudWatch, from the deploy's end (21:40:48Z) to 22:36Z: at 22:00Z, 1 invocation, 0 errors; at 22:03Z, 60 invocations, 0 errors. The 60 are the `refreshPodcast` mutation, as production holds 30 podcasts (perhaps two pulls to refresh in the owner's phone check; inferred). Only one hourly run had happened since the deploy.

**Sizes.** "Before" is `4355256`, the base of run 1's integration branch (`ticket/01-06-14-iphone-only-tests`, #120), the commit before ticket 01. "After" is this branch's tip. Lines from `wc -l` on every tracked file in the category.

| What | Files | Before | After | Change |
| --- | --- | --- | --- | --- |
| Client production code | `src/**/*.{ts,tsx}`, less tests and `src/test/` | 14,098 | 11,448 | −2,650 |
| Client styles | `src/*.css` | 2,531 | 2,490 | −41 |
| Client tests and test support | `src/**/*.test.{ts,tsx}`, `src/test/` | 20,335 | 15,644 | −4,691 |
| Backend production code | `amplify/**/*.ts`, less tests and `amplify/test/` | 3,423 | 3,052 | −371 |
| Backend tests and stand-ins | `amplify/**/*.test.ts`, `amplify/test/*.ts` | 4,073 | 3,633 | −440 |
| Swift | `ios/**/*.swift`, less the generated `Package.swift` | 9,173 | 9,162 | −11 |
| Scripts, with the builds tests | `scripts/` | 1,433 | 1,418 | −15 |
| Configuration | workflows, `amplify.yml`, `package.json`, Vite, Vitest, TypeScript and Capacitor config, `index.html`, `site/`, `public/` | 722 | 682 | −40 |
| Client tests | | 863 | 628 | −235 |
| Backend tests | | 319 | 296 | −23 |
| Builds tests | | 26 | 33 | +7 |

All 1,208 tests passed before, and all 957 after. The three home-screen PNGs went too, and `icon.svg` moved from `public/` to `src/`.

**Against the spec's "Expected size":**

- Client production code: −2,650 against about −2,500. As expected.
- Client tests and test support: −4,691 against about −5,800 to −6,400 (3,250 web-only, 1,950 repeats, 580 of stand-ins, and part of the 600 of leftovers). About 1,100 to 1,700 fewer went. Tests: −235 against −254 (160 web-only, 94 repeats) plus the sure duplicates. Why: moved tests got longer, as driving native code's stand-in takes more lines than the fake audio element did; ticket 09 moved 14 that the audit called repeats, as no iPhone test could be named for them; ticket 06 added 2 touch tests; the review fixes restored 6 (#136); and the iPhone stand-ins gained helpers (`src/test/nativePlayback.ts`).
- Backend production code: −371 against about −370. As expected.
- Backend tests: −440 against about −360, as ticket 01's sure duplicates went too.
- Swift: −11, the two leftovers.
- Build configuration, install files, release scripts and their tests: the files kept or removed fell by 296 lines (about 260 without `icon.svg`, which moved to `src/`), at the low end of the expected 300 to 700. The retirement page (`site/index.html`, 91), its tests (`scripts/publishedSite.test.ts`, 115) and the published site's helper (`scripts/amplifyFrontend.ts`, 35) are 241 new lines, so the net is −55. The spec expected the removal, not what replaced the web app. (A raw diff shows about 539 lines out and 484 in, but most of that is rewriting within kept scripts and tests.)
- Expected to go and stayed: only the helper that builds the client (above), without its mode. And, outside the spec's list, the redundant listener below.

**New ticket.** The review of tickets 09 to 13 (#136) found that `stateWhileVisible` in `src/player.ts` listens for the page being shown itself, and that the catch-up test passes without it. Read here: on the iPhone, the player asks native code for its state whenever the page is shown, and telling the screens makes them read the state again, so the listener looks redundant; it is not proven dead, as the player passes over that answer while a command is unanswered. That is more than a correction to a document, so it is ticket 16, `ready-for-agent`, and not fixed here.
