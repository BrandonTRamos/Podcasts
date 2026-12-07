# TinCan: the iPhone app only

Status: ready-for-agent

Tickets: `issues/01` to `issues/15`. See "Order of work".

## Problem Statement

I listen on the iPhone app. The web app and the installed web app are still built, tested, deployed and documented beside it, and I no longer want either.

Keeping them costs me every time anything changes:

- **Two of everything that touches the device.** There is a player for the web and one for the iPhone, downloads for the web and for the iPhone, a playback log for each, and a backend service (the download fallback) that only the web ever calls.
- **Tests outweigh the code they test.** The client has about 14,100 lines of production TypeScript and about 20,300 lines of tests and test stand-ins. Roughly a quarter of those tests cover the web's own code, or repeat on the web what an iPhone test already checks.
- **Almost every test is built on the web's player.** 36 of the client's 55 test files build the app over the web's player and downloads, including the ones about the library, search and show notes, which have nothing to do with either. So the screens I use on the phone are mostly tested through a client I don't use.
- **Signed iPhone builds depend on the web app being live.** A signed build reads production's configuration back out of the web app's script, then builds the web app again to compare pages. The web app can't go until that is replaced.
- **A few leftovers** from finished work are still there: clean-up for ticket 02's audio test, the one-off move of the sign-in to the keychain, some tests that repeat each other.

There is very little dead code. An audit on 2026-12-06 found every native bridge method called, every backend operation used, no unused Swift symbol and no unused style class. The weight is the second client and its tests.

## Solution

TinCan is the iPhone app and its backend, and nothing else.

- The iPhone app does exactly what it does today. I see no difference on the phone.
- The web app's address shows a short page saying that TinCan is now the iPhone app. Opening it in a browser that had the web app clears what the web app left there.
- Everything that only the web app or the installed web app used is gone: code, tests, test stand-ins, build steps, backend resources and documentation.
- Every client test runs over the iPhone app's own player, downloads, sign-in and log, on the stand-in native bridge.
- Signed iPhone builds get production's configuration from a file the deploy publishes, with no web app to build or compare.
- The leftovers from finished work are gone.

Expected size, counted by reading on 2026-12-06 with nothing run, so approximate:

| What | Lines removed |
| --- | --- |
| Client production code | about 2,500 of 14,100 |
| Client tests that cover only the web's code | about 3,250 (160 tests) |
| Client tests that repeat an iPhone test | about 1,950 (94 tests) |
| Web stand-ins in the test support | about 580 of 1,590 |
| Backend production code (download fallback) | about 370 of 3,400 |
| Backend tests and stand-ins for it | about 360 |
| Build configuration, install files, release scripts and their tests | about 300 to 700 |
| Leftovers and duplicate tests | about 600 |

About 350 tests are kept and moved onto the iPhone app's stand-ins. Most need only the line that builds the app changed.

## User Stories

1. As the owner, I want the iPhone app to behave exactly as it does today, so that this costs me nothing as a listener.
2. As the owner, I want one client to maintain, so that a change is made and tested once.
3. As the owner, I want the web's player gone, so that a playback fix is never made in the wrong one.
4. As the owner, I want the web's downloads gone, with the browser file storage under them, so that there is one way episodes are stored.
5. As the owner, I want the service worker, the manifest and the home-screen icons gone, so that nothing builds or tests an installed web app nobody installs.
6. As the owner, I want the new-version banner and the reload behind it gone, so that the screens hold nothing the iPhone app can never show.
7. As the owner, I want the download fallback gone from the backend, with its function, table and bucket, so that I stop paying for and being alerted about something nothing calls.
8. As the owner, I want the three AWS packages that only the fallback used gone, so that installs and audits are smaller.
9. As the owner, I want the web app's address to say that TinCan is now the iPhone app, so that an old bookmark doesn't open a broken page.
10. As the owner, I want a browser that still has the web app stored to be shown that page and not the stored app, so that I never use a client that no longer matches the backend.
11. As the owner, I want that page to remove the web app's stored downloads from the browser, so that my computer gets its disk space back.
12. As the owner, I want that page to remove the web app's sign-in from the browser, so that no tokens are left on a computer I have stopped using for TinCan.
13. As the owner, I want signed iPhone builds to carry on after the web app is gone, so that the build on my phone never expires for want of a new one.
14. As the owner, I want a signed build to take production's configuration only when production is that commit's backend, as now, so that the app on my phone never talks to a backend it wasn't built for.
15. As the owner, I want a signed build to fail when it can't get that configuration, as now, so that the app never ships unconfigured.
16. As the owner, I want the backend still deployed by a merge to `main`, so that nothing about how I ship changes.
17. As the owner, I want the web app retired late in the work and in one pull request, so that I can undo it with one revert if the iPhone app lets me down.
18. As the owner, I want to be told plainly that the iPhone app becomes my only way to listen, so that I choose that knowingly.
19. As the owner, I want every screen I use tested over the iPhone app's own player and downloads, so that a green check is about the app on my phone.
20. As the owner, I want no behaviour to lose its test in the move, so that removing code doesn't quietly remove safety.
21. As the owner, I want a test deleted as a repeat only when the iPhone test that covers it is named, so that "repeat" is checked and not assumed.
22. As the owner, I want a test that fails once moved onto the iPhone app's stand-ins treated as a finding, so that a real fault in the iPhone app isn't hidden by weakening the test.
23. As the owner, I want dragging tested as a finger does it, so that reordering my library and queue is tested the way I do it.
24. As the owner, I want the clean-up for ticket 02's audio test gone, so that the app stops doing at every launch what it finished long ago.
25. As the owner, I want the one-off move of the sign-in from web storage gone, so that the sign-in code holds only what it does now.
26. As the owner, I want to stay signed in through that change, so that removing old code doesn't sign me out.
27. As the owner, I want tests that repeat each other reduced to one, so that a change breaks one test and not three.
28. As the owner, I want the client built once in CI and once in the deploy, so that checks finish sooner.
29. As the owner, I want to keep looking at the screens in a desktop browser while working on them, so that a style change doesn't need a build on my phone to be seen.
30. As the owner, I want the README to describe only what exists, so that I am not reading about a web app that is gone.
31. As the owner, I want the glossary to say that the web app is retired, so that tickets and agents stop writing for it.
32. As the owner, I want the decision recorded with its reasons, so that I can see later why there is no web app.
33. As the owner, I want the ticket for the installed web app's last manual check closed, so that the tracker shows nothing waiting on me that can't happen.
34. As the owner, I want the history of finished tickets kept, so that the iPhone notes that cite them still have their evidence.
35. As the owner, I want the size before and after reported, so that I can see what the work bought.
36. As an agent taking a ticket, I want one way to build the app in a test, so that I never have to choose between two.
37. As an agent taking a ticket, I want the boundary between the screens and the device to name only what the iPhone app has, so that I can't build on something that is never there.
38. As an agent taking a ticket, I want each ticket to leave the checks green by itself, so that work can stop between any two tickets.
39. As an agent taking a ticket, I want to know which tests die, which are repeats and which move, so that I don't have to redo the audit.
40. As an agent adding a feature later, I want the iPhone notes to stay true, so that I am not misled about how the app is built.

## Implementation Decisions

**One client.** The iPhone app is the only client. The web app and the installed web app are retired, and nothing is built, tested or deployed for them. This is recorded as a new decision record. It does not contradict decision 2 (the iPhone app is a shell around web code with our own native audio), which stands: the screens are still web code inside the shell. Only the clause "the same built files as the web app" is out of date, and the new record says so.

**What goes, because only the web app or the installed web app used it:**

- The web's player: the engine on an audio element, its recovery from stuck and stale files, its link to the browser's media controls, and the audio-session claim.
- The web's downloads: the download manager, the browser file storage and its worker, the screen hold and the storage-persistence request.
- The app shell: the service worker, its build step, the manifest, the home-screen icons and the install tags on the page.
- The new-version watch, the update banner and reload.
- The kept place. The app kept the listener's place itself only because the web's player could not. The iPhone's player keeps it natively.
- The web's playback log: recording the audio element's events, and how the last run ended.
- The web's half of the entry point, and the build-time switch that says which client this is.
- The download fallback, in the client and the backend.
- Mouse-only handling: the mouse path of press-and-hold dragging, and the one style rule for a pointer that hovers. What handles the long-press menu stays, as a finger's long press opens it too. So do the rules for a wide window, which the iPhone app uses when turned on its side.
- States and messages that only the web's code could produce, such as a download being prepared by the backend. One goes only when no iPhone path can produce it. Where that isn't certain, it stays.

**What stays untouched:** the screens, listening state and its syncing, the local copy of the library, the session memory, the iPhone's player, downloads, sign-in and log, the native bridge, and all Swift code apart from the two leftovers below.

**The boundary between the screens and the device keeps its shape and loses members.** It is still auth, data, player, device and downloads. Removed from it: the player saying whether it keeps the place, the device's reload and new-version watch, the browser-only device (files, fetch, screen hold, persistence), the audio element and media controls it described, and the data API's download staging. Modules are not renamed and the boundary is not redesigned.

**One build.** There is one client build, which is today's iPhone build. The mode switch goes. CI builds the client once.

**Hosting stays, and publishes a small static site.** Amplify Hosting remains connected to `main`, because it is the backend's only deploy path and holds the alert settings. Its checks and the backend deploy are unchanged. In place of the web app, it publishes three things:

- **A retirement page.** It says that TinCan is now the iPhone app. On opening, it clears what the web app left in that browser: the service worker's registration and stored shell, the stored downloads, and the local records, sign-in included. The old service worker asks the network first for a page, so a browser that still has the web app stored is shown this page whenever it is online.
- **Production's configuration**, as the file the backend deploy writes. It is already public: the web app serves it to every visitor inside its script.
- **The deploy marker**, saying which commit is deployed and the SHA-256 of the configuration file published with it. As now, failing to write it never stops the deploy.

**Signed iPhone builds read the configuration file.** A signed build:

1. reads the marker;
2. requires, as now, that the deployed commit, this commit and every commit between have the same backend inputs;
3. fetches the configuration file and requires its hash to be the marker's, so files from two deploys can't be mixed;
4. writes it for the build.

Gone with this: reading the configuration back out of a built script, building the web app to compare pages, and the helper that builds the client in a given mode. The rule that a signed build waits for production to be its commit is unchanged. So is the list of backend inputs.

Hosting's change and the signed build's change land in one pull request. The hosting configuration is a backend input, so a signed build from that commit waits until production is that commit, and then finds the new marker. No step is needed between them.

**The download fallback leaves the backend** after the web app is retired, as the web app is its only caller: the function, the staging table, the staging bucket with its cross-origin rule, and their permissions. The deploy deletes the bucket, which empties itself, and the table, which holds only records less than a day old. Whether Amplify deletes a model's table without being told to is not known: the ticket finds out in the sandbox before production. The alerts find their functions by themselves and need no change. The Node version rule is left alone: it finds less to do.

**Looking at the screens in a browser.** `npm run dev` stays, as a look at the screens only: the iPhone app's page in a desktop browser, over the stand-in native bridge that the tests use, against the sandbox. It plays nothing and downloads nothing. None of it may be in the build that ships. It must need no more than an entry point and the existing stand-ins. If it needs a second player or anything like one, it is dropped and the ticket says so.

**Leftovers that go whatever else happens:**

- Swift: removing ticket 02's audio test files at launch, and removing the record file that builds before ticket 06 left. Both ran on build 8.1, which the owner's phone has had.
- The client's forgetting of ticket 02's audio test keys, for the same reason.
- Two methods of the fake backend that no test calls.

**The move of the sign-in from web storage goes, by itself.** Build 8.1 moved the sign-in to the keychain on the owner's phone, and the tokens have been renewed and saved there since. After this:

- the iPhone's sign-in never reads tokens from web storage, and nothing copies them;
- a keychain item marked as a copy is read as any other item;
- signing out removes the tokens from the keychain and ends the session at Cognito, as now.

Everything else about the sign-in is unchanged: the keychain read once for each page, the app opening when the keychain can't be read, renewals saved as a whole set, and signing out never being undone by a late renewal. This is its own ticket, so it can be left out or reverted without touching the rest.

**Documentation is corrected by the ticket that makes it wrong**, with one sweep at the end:

- The glossary marks the web app as retired, as it already does the installed web app, and drops wording that sets the two clients against each other.
- The README loses the web-only parts of "Offline" and "In the background", describes the new deploy and the browser look at the screens, and keeps the iPhone section.
- The iPhone notes are corrected where they mention the web build, the staging bucket or how configuration is fetched.
- The installed web app's last manual check (ticket 17 of the first spec) is set to `wontfix`, with a comment saying why.

## Testing Decisions

A good test here says what the listener sees or what a deploy would make, and is driven the way the iPhone app is driven. It does not count calls, read stored records' exact text, or pick elements by class.

**One seam.** Client tests build the app one way: the iPhone app's real player, downloads, sign-in and log, over the stand-in native bridge, with the fake backend. That is the existing `fakeIphoneServices`, and the twelve iPhone suites are the prior art. The web's way of building the app goes, with the fake audio element, the fake media controls, the fake file storage and the fake network. No new seam is added.

**Every web-side test is one of three kinds.** By the audit:

| Suite | Tests | Dies with the web's code | Repeats an iPhone test | Moves |
| --- | --- | --- | --- | --- |
| Playback | 33 | 6 | 16 | 11 |
| Media controls | 26 | 26 | 0 | 0 |
| Background | 36 | 28 | 4 | 4 |
| Downloads | 29 | 17 | 9 | 3 |
| Download fallback | 9 | 9 | 0 | 0 |
| Download management | 24 | 0 | 23 | 1 |
| Offline | 17 | 2 | 3 | 12 |
| Last episode | 11 | 4 | 5 | 2 |
| Queue | 32 | 5 | 17 | 10 |
| Listening | 22 | 1 | 11 | 10 |
| Preview playback | 9 | 0 | 2 | 7 |
| Chapters | 16 | 0 | 0 | 11 (5 need no services) |
| Signing back in | 16 | 15 | 0 | 1 |
| App, splash, configuring Amplify | 14 | 1 | 4 | 9 |
| Web playback log, app shell, audio session, installable, new version, file storage | 46 | 46 | 0 | 0 |

The 21 suites about the library, search, categories, favorites, feeds, show notes, transcripts, chapters' links, previews, settings and unsubscribing (289 tests) all move. About 232 need only the way the app is built changed, 21 need their playback assertions said in the stand-in bridge's terms, 5 need real rework, and 2 die: they test a browser's habit of ignoring an early seek.

The counts are a guide. The ticket's own reading decides each test.

**Rules for the move:**

- Tests move first, while the web's code is still there. Only then is the web's code deleted, with the tests that die and the repeats. So nothing is ever untested while it ships.
- A moved test asserts what it asserted before. Only how it drives playback and downloads changes.
- A test is deleted as a repeat only when the pull request names the iPhone test that covers it. If none can be named, it moves.
- A test that fails once moved is a finding. Fix the cause or report it. Do not weaken the test.
- Tests that open a second device do so through the fake backend's own "another device".
- The one iPhone suite that uses the web's player as its second device is changed the same way.
- Dragging is driven by touch. No test drives the touch path today, and it is the only one a phone uses. The mouse path goes once nothing drives it.
- Each pull request states the number of tests before and after, and accounts for the difference.

**Signed builds' configuration** is tested where it is now: against temporary git repositories and a made-up live site. Kept: the marker read strictly, the backend unchanged between commits, the list of backend inputs. New: the configuration file's hash must be the marker's. Gone: the tests of parsing a built script and of comparing pages.

**The builds tests** assert what the one build leaves on disk: no service worker, no manifest, none of the browser look at the screens, and the configuration present. A new one asserts that the published site holds the retirement page, the configuration and the marker, and nothing else.

**The retirement page's clearing** is checked once by hand, in the owner's desktop browser, after the deploy. It is a few lines that run in a real browser against real stored data, which a test in a made-up browser would not prove.

**The backend** keeps its tests at the handler seam. The download fallback's tests and stand-ins go with it. Removing the staging resources is proven by a sandbox deploy, as the Node 24 work was.

**Duplicate tests removed, whatever else happens.** Only those the audit was sure of:

- Client: "is skipped to the next one queued" in iPhone playback (inside the iPhone queue's own test); "opens a subscribed result's podcast" in search; "says so when the episode has no show notes"; "opens the podcast on a short press" in library order; "shows new episodes as the hourly refresh finds them" in feed refresh; the subscribe button's states, tested three times, kept once; the cached podcast from before descriptions existed.
- Backend: the description cases that repeat feed ingest and the chapters suite; the shared file-fetch cases repeated between published chapters and transcripts; the test of the test set-up itself.

Consolidations the audit was unsure of are left alone. See "Out of Scope".

**Swift tests all stay.** None covers the two leftovers. They run as one job, so removing any would save nothing.

**The sign-in.** With the move from web storage gone, its tests go: the eleven under "the tokens that earlier builds kept in web storage", and the sign-out cases that exist only because web storage might hold tokens. Every other sign-in test stays and must pass unchanged. One test is added: a keychain item marked as a copy is read like any other, and the listener stays signed in.

## Out of Scope

- **Any change to what the iPhone app does.**
- **Renaming or reshaping what is kept.** Modules keep their names, and the boundary keeps its five parts.
- **Swift**, beyond the two leftovers.
- **The schema**, beyond the staging model: the relationship between podcasts and episodes that nothing follows, the two episode fields no client reads, and the reading of episodes stored before an index existed. Each needs production data to judge.
- **Test consolidations the audit was unsure of**: the session memory checked in three suites, the sanitiser asserted for two components, alarm settings restated in the alerts tests, and the like.
- **The history of finished tickets.** The iPhone notes cite their comments as evidence, and the tracker reads their statuses.
- **The signing wizard, the lockfile repair and the Node version rule.** All are still needed.
- **Path filters on the workflows**, so that a change to documents alone starts no macOS job. Worth doing, but it is not removal.
- **Upgrading dependencies.**
- **Deleting the Amplify app or its hosting.** The backend deploys through it.

## Order of work

Each ticket leaves the checks green and the iPhone app unchanged.

| Ticket | What | Blocked by |
| --- | --- | --- |
| 01 | Leftovers and sure duplicate tests go | none |
| 02 | Suites that neither play nor download run on the iPhone app's stand-ins | 01 |
| 03 | Feature suites that play or download run on the iPhone app's stand-ins | 02 |
| 04 | Playback tests the iPhone suites lack move over | 03 |
| 05 | Queue, listening, offline and download tests the iPhone suites lack move over | 03 |
| 06 | Dragging is tested by touch, and its mouse path goes | 02 |
| 07 | The web app is retired, and signed builds read a published configuration | 03, 04, 05, 06 |
| 08 | Check the retirement in production | 07 |
| 09 | Web-side tests that repeat an iPhone test go | 08 |
| 10 | `npm run dev` is a look at the iPhone app's screens | 08 |
| 11 | The installed web app's pieces go | 08 |
| 12 | The web's player and downloads go, leaving one build | 09, 10, 11 |
| 13 | The download fallback leaves the backend | 12 |
| 14 | The sign-in's move from web storage goes | none |
| 15 | Sweep: documents, production and the sizes | 13, 14 |

Tickets 02 to 06 change no production code, apart from 06's mouse path. Ticket 07 is the only one that changes anything for the owner outside the phone. Until ticket 13 merges, reverting 07 brings the web app back whole, apart from what the retirement page cleared in a browser that opened it. Tickets 09 to 12 come after 08 so that nothing of the web app's loses a test while it is still deployed.

## Further Notes

- **The iPhone app becomes the only way to listen.** Decision 2 notes that listening locked for longer than 79 seconds was never measured, and that the decision should be revisited if native audio can't be made reliable. Most of the iPhone tickets' phone checks were accepted untried. Today the web app is what I would fall back on. After ticket 07 there is none, short of a revert and a deploy. That is why ticket 07 comes after the tests have moved and before anything is deleted.
- **The audit ran nothing.** No dependencies were installed, so every count is from reading, and every "needs only the build line changed" is a judgement. Expect some tests in the easy pile to need more.
- **What the audit did not read line by line:** the largest Swift file, parts of the web playback log, signing-back-in and background suites, and the bodies of some iPhone suites. The ticket that deletes a repeat reads both tests.
- **The retirement page reaches a stored web app only when online.** Offline, the old worker opens the stored app, which then can't reach anything new. Nothing is done about that.
- **The web app's address is in the staging bucket's cross-origin rule** and nowhere else in the backend. It goes with the bucket.
- **The owner has no Mac.** Ticket 01's Swift change, like any other, is compiled and tested only on the cloud runners.

### Decided without discussion

Made on the owner's behalf while writing this. Any of them is cheap to change before its ticket starts.

- "Non-native" was read as everything only the web app or the installed web app uses. The screens are web code and stay.
- A retirement page at the old address, which clears the browser's stored data, in place of an empty site or a page that asks the owner to clear it by hand.
- The configuration is published as a file and its hash put in the marker, in place of fetching it with AWS credentials in the workflow, which the iPhone notes already rejected.
- `npm run dev` is kept as a silent look at the screens, and not removed.
- The mouse path of dragging goes, and dragging is tested by touch. Wide-window rules and the long-press menu's handling stay: the phone uses both.
- The move of the sign-in from web storage is in scope, as its own ticket.
- Only duplicates the audit was sure of are removed.
- Tests move before any production code is deleted, though that means the web's code lives a few tickets longer.
- The breakdown into fifteen tickets, their order and what blocks what.
- Ticket 12 is split from 11, and 09 from 12, so that each fits one sitting. They could be merged.
- The history of finished tickets is kept.
- The Amplify app and its hosting are kept as the deploy path.
