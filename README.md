# TinCan

A single-user podcast player: an iPhone app around web code ("iPhone app", below). The web app is retired, and the iPhone app is the only client (`docs/adr/0003-the-iphone-app-is-the-only-client.md`); its code is still here until the tickets that remove it. React + TypeScript client (Vite), AWS Amplify Gen 2 backend (Cognito, AppSync + DynamoDB). See `.scratch/tincan-podcast-app/spec.md`.

**Production:** AWS Amplify Hosting app `TinCan`, id `d1s9jkcv1hp6j9`, us-east-1. Its address, https://main.d1s9jkcv1hp6j9.amplifyapp.com, shows the retirement page ("Pipeline").

## Prerequisites

- Node 24 (`.nvmrc`) and the npm it ships (npm 11). Run `nvm install` once in the repo to get it
- AWS credentials for your account configured on this machine (`aws sts get-caller-identity` should succeed)

```sh
npm install
```

`npm install` runs `scripts/repair-lockfile.cjs` afterwards. Some Amplify packages publish inconsistent bundles, which leave npm's lockfile out of sync with what `npm ci` expects. npm 11 still does this (as npm 10 did), so the script stays; it writes npm's own resolved tree back to `package-lock.json`. Commit the lockfile it leaves.

## Start the sandbox (backend)

Each developer gets a personal cloud sandbox: a private copy of the backend in your AWS account.

```sh
npm run sandbox                  # deploy, then watch amplify/ and redeploy on change
npx ampx sandbox --once          # deploy once and exit
npx ampx sandbox delete          # tear it down
```

Deploying writes `amplify_outputs.json` at the repo root. The client reads it at startup. It is git-ignored.

## Create the owner's account

Sign-up is disabled, so the one account is created by an admin. After the sandbox is deployed:

```sh
POOL=$(node -p 'require("./amplify_outputs.json").auth.user_pool_id')
read -r -p 'Email: ' EMAIL
read -r -s -p 'Password: ' PASSWORD; echo

aws cognito-idp admin-create-user --user-pool-id "$POOL" --username "$EMAIL" \
  --user-attributes Name=email,Value="$EMAIL" Name=email_verified,Value=true \
  --message-action SUPPRESS
aws cognito-idp admin-set-user-password --user-pool-id "$POOL" --username "$EMAIL" \
  --password "$PASSWORD" --permanent
unset PASSWORD
```

The password needs at least 8 characters with upper case, lower case, a number and a symbol. `--permanent` matters: the app has no "set a new password" screen.

## Run the app locally

A look at the iPhone app's screens in a desktop browser, so a change to a screen or a style can be seen without a build on the phone. With the sandbox deployed:

```sh
npm run dev
```

Open the printed URL and sign in with an account in the sandbox's user pool ("Create the owner's account", above). Every signed-in account sees the same library.

The page is the iPhone app's (`vite --mode iphone`), put together as the iPhone app is, with the real sign-in and data against the sandbox, but over the stand-in native bridge that the tests use (`src/lookAtTheScreens.ts`, over `src/test/fakeNativeBridge.ts`). So what it can't do:

- **Play**: pressing play shows the player's screens, and nothing is heard. Now playing stays loading, at 0:00.
- **Download**: nothing is fetched or kept. A download asked for stays in progress until it is cancelled.
- **Stay signed in through a reload**: the stand-in keychain is in memory. Sign in again.
- **Anything else native code does**: the lock screen, interruptions, the playback log's native lines.

None of it is in a build: `scripts/iphone/clientBuilds.test.ts` fails if the dev entry or a stand-in is in the iPhone app's.

## Checks

```sh
npm run lint        # oxlint
npm run typecheck   # client, scripts/, Vite and Vitest config, and amplify/ backend
npm test            # all tests, once
npm run check       # all three
npm run test:watch  # tests in watch mode
```

## Tests

Two seams, one per deployable, and the builds themselves, run as three Vitest projects (`vitest.config.ts`). The iPhone app's Swift has unit tests of its own, which run only on GitHub (below):

- **client** (`src/**/*.test.{ts,tsx}`, jsdom): renders `<App>` and drives it as a user would with Testing Library. The UI reaches the backend, the player, downloads and the device only through the `Services` interface in `src/services.ts`. In production `src/main.tsx` assembles the services: `amplifyServices()` for the backend, the web's player (`createWebPlayer` in `src/player.ts`) on a plain `<audio>` element and the browser's media session, and the web's downloads (`createWebDownloads` in `src/downloads.ts`) over the browser's file storage and `fetch`, opened afresh each time the listener signs in. Tests assemble them with `fakeWebServices` (`src/test/fakes.ts`): in-memory fakes of the backend and the device, with the real player on a fake audio element and fake OS media controls, and the real downloads over the fake device. Build the services again for each relaunch a test makes. Tests of the iPhone app (`src/Iphone*.test.tsx`) do the same with `fakeIphoneServices`, over a `FakeNativeBridge`, which stands in for its native code and outlasts the page. Both that and `src/iphoneServices.ts`, which production uses, call `assembleIphoneServices`. `src/IphoneSession.test.tsx` gives `iphoneServices` itself a fake bridge, to run Amplify's own sign-in over a fake Cognito.
- **backend** (`amplify/**/*.test.ts`, node): invokes function handlers with an event. Real network access is refused by `amplify/test/setup.ts`. Tests fake outbound HTTP with `fakeHttp` and the data store with `fakeFeedStore` (both in `amplify/test/fakes.ts`; the fake store also plays the request table's stream), and use fixture feeds from `amplify/test/fixtures/`. The fake HTTP answers conditional requests with 304 as a real server would. The download stager's tests use `amplify/test/stagingFakes.ts` instead: a fake audio host that streams files made only as they are read, a fake staging store and a fake bucket. Handlers are built by factories in `amplify/feeds/`, `amplify/directory/` and `amplify/downloads/` that take the store (and, for the stager, the bucket); `amplify/functions/*/handler.ts` wires in the real ones (`amplifyFeedStore.ts` and `amplifyStagingStore.ts`, the AppSync data API; `s3StagingBucket.ts`, S3).
- **builds** (`scripts/**/*.test.ts`, node): runs the real Vite build of each client and checks what it leaves on disk. Also builds scripts around a made-up backend configuration, and checks that it can be read back out of them. Others make a git history and run `amplify.yml`'s marker command in it, to check what counts as production being this commit. No test deploys anything or uses the network.
- **Swift** (`ios/App/AppTests/`): tests what can be told apart from Apple's audio and app classes. `npm run check` doesn't run them. `iphone.yml` does, on macOS, for every pull request. More is in "Native code" below, and [`docs/iphone/capacitor-and-swift.md`](docs/iphone/capacitor-and-swift.md) has how to add one.

`amplify/alerts/alerts.test.ts` (backend project) synthesizes the alerts into a CloudFormation template with the CDK's `Template` assertions and checks the budget, the alarms and the email subscription; it deploys nothing. `amplify/runtime/runtime.test.ts` does the same for the backend's Node version rule, and checks it against `.nvmrc`.

`src/installable.test.ts` (client project) checks what a desktop browser reads to install the app: the manifest, the `<head>` tags and the icon files in `public/`. `src/appShell.test.ts` (client project) drives the service worker's install, activate and fetch events, with a fake Cache Storage and network, rather than rendering `<App>`.

## Feeds

Subscribing returns at once and finishes in the background; the client learns the outcome through data subscriptions.

- **Subscribe** (`subscribe` mutation, `amplify/feeds/subscribe.ts`): refuses URLs that are not http or https, says if the feed is already in the library, and otherwise records a pending `SubscribeRequest` and returns it. Requests expire after a day (DynamoDB time to live).
- **Ingest** (`ingest-feed` function, `amplify/feeds/ingestFeed.ts`): triggered by the `SubscribeRequest` table's stream for each new request (wired in `amplify/backend.ts`, up to 4 requests at once). It fetches and parses the feed. A bad feed marks the request `unreachable`, `notAFeed` or `failed`, and nothing is added to the library. A good feed adds the podcast, marks the request `subscribed`, then ingests the newest `FIRST_INGEST_EPISODE_LIMIT` episodes (100; set in `amplify/functions/ingest-feed/resource.ts`). Episode IDs derive from the podcast and the item's GUID (or enclosure URL), so ingesting the same feed again creates no duplicates.
- **Chapters and transcripts**: from each item the parser takes its `podcast:chapters` address, and the address and kind (`json`, `webvtt`, `srt` or `text`) of one `podcast:transcript`: the best kind, in that order, and of two of one kind the first. The kind comes from the tag's type, or failing that the address's ending; HTML and kinds it can't tell are ignored, as are addresses that aren't absolute http or https. Both addresses are secrets, like the feed's: never logged, and never asked for by the client.
- **Published chapters** (`publishedChapters` query, `published-chapters` function, `amplify/episodeFiles/`): given an episode's ID, fetches the chapters file its feed points to, which the browser can't (most hosts don't allow it), and reads it (`readPublishedChapters.ts`). It answers `found`, `none` (no file, no such episode, or fewer than two usable chapters; nothing is fetched without a file) or `unavailable` (unreachable, an error status, over 1 MB, or over 10 seconds). Nothing is kept: each call fetches again. The fetch (`fetchFile.ts`) is shared by the files an episode's feed points to: http and https only, a 10-second limit, a size limit from the caller, never throws, and returns nothing holding the address. The client remembers what it finds, and "none", in memory for the last 50 episodes asked about, until signing out (`src/sessionMemory.ts`), and uses them in now playing before show-notes chapters (`src/chapterSources.ts`).
- **Transcripts** (`transcript` query, `transcript` function, `amplify/episodeFiles/`): given an episode's ID, fetches the transcript its feed points to with the same shared fetch, up to 10 MB, and reads it as what it is, whatever the feed called it (`readTranscript.ts`): WebVTT (by its header), the Podcasting 2.0 JSON format (an object with a list of `segments`), SRT (by its timing lines), and anything else as plain text, one cue for each paragraph. A web page or XML document (a server's error page) has no cues. The kind the feed gave is not used to read it. Passages from one speaker that follow one another are joined into cues of a few sentences (a cue ends where the speaker changes, at the first sentence end after 200 characters, or before passing 500); plain text's paragraphs are the publisher's own, and not joined. It answers `found`, `none` (no transcript, no such episode, or no cues; nothing is fetched without one) or `unavailable` (unreachable, an error status, over 10 MB or 10 seconds, or cues coming to over 1 MB as JSON, well under AppSync's 5 MB limit on a handler's answer). The client learns whether an episode has a transcript from its kind, never its address, asks for it only when Transcript is chosen on the episode's screen (`src/Transcript.tsx`), and remembers it in memory for the last 3 episodes asked about.
- The client (`src/LibraryScreen.tsx`) shows "Checking the feed…" while the request is pending, then opens the podcast or shows the error.
- **Refresh** (`refresh-feeds` function, `amplify/feeds/refreshFeeds.ts`): EventBridge Scheduler runs it every hour for every podcast, and the `refreshPodcast` mutation runs it for one podcast (invoked asynchronously, so the mutation returns at once). Each feed is fetched with a conditional GET (`If-None-Match` / `If-Modified-Since` from the stored `etag` / `lastModified`); a feed the server says is unchanged is written nothing. A changed feed's newest `EPISODE_LIMIT` items (the same 100) are stored: new episodes are added, and an episode whose audio URL (or any other field) changed is updated in place under the same ID. Then the podcast's details, version and `lastFetchedAt` are written. A podcast whose `feedReaderVersion` is behind `FEED_READER_VERSION` (`amplify/feeds/parseFeed.ts`) is fetched in full once, whatever its server says, and the version is written last; raising the number is how a change to what is taken from feeds reaches episodes already stored. A failing feed records `lastFetchError` on its podcast (once, not every hour) and the run carries on; an unexpected failure is recorded as `failed` and makes the run fail after the others are done.
- **Latest episodes**: every episode carries `listing: 'latest'` (`amplify/data/latestEpisodes.ts`), so one index query (`listEpisodesByDate`, sorted on `publishedAt`) gives the newest across all podcasts. Undated episodes are left out of it. Episodes stored before this index existed are added to it the first time a refresh looks at them.
- The podcast screen shows when the feed last refreshed, whether the latest attempt failed, and a Refresh button. The library's Latest screen lists the 50 newest episodes across all subscriptions.
- **Unsubscribe** (`unsubscribe` mutation, `unsubscribe` function, `amplify/feeds/unsubscribe.ts`): deletes the podcast's listening states (queue places with them), then its episodes, then the podcast, then sweeps once more for any written meanwhile (a failure in that last sweep is logged, not reported, since the podcast is already gone). The podcast goes last, so one that fails part-way stays in the library and unsubscribing again finishes the job. Unsubscribing from a podcast already gone succeeds. A missing or blank podcast ID is refused before anything is listed, since without it the data API would drop the filter and match every record. The client's podcast screen asks to confirm first, then stops an episode of the podcast that is playing (so it saves no position meanwhile), and once done forgets its listening state on the device and returns to the library.
- **OPML import** (client only, `src/opml.ts`, `src/opmlImport.ts`): the library's "Import OPML file" reads every outline with an `xmlUrl` (at any depth, each feed once) and subscribes to each through the `subscribe` mutation, 4 at a time, so a long file neither holds up the app nor floods the backend. Podcasts appear as each is added; the import carries on while the listener uses other screens. A feed whose outcome hasn't arrived after 10 minutes counts as failed, so the import always finishes. It ends with a count of added, skipped (already in the library) and failed feeds, naming the failed ones. A file over 5 MB is refused unread, and one that isn't well-formed XML with an `<opml>` root is refused with an error.
- Feed URLs are secrets: handlers never log them, and unexpected errors are logged and rethrown with URLs redacted.

## Search

- **Search** (`searchPodcasts` query, `search-podcasts` function, `amplify/directory/searchPodcasts.ts`): asks the iTunes Search API (no key needed) for up to 25 podcasts matching the term, and returns each one's title, author, artwork and feed URL, in the directory's order. Results with no http or https feed are left out. A result whose feed URL is already in the library carries that podcast's ID. If the directory can't be reached or gives no usable answer, the query returns `directoryUnavailable` rather than failing.
- **Top shows** (`topPodcasts` query, `top-podcasts` function, `amplify/directory/topPodcasts.ts`): reads one of Apple's podcast charts (no key needed), for one genre or over all, and returns up to 50 podcasts, most popular first, in the same shape as a search. The chart names its podcasts without their feeds, so they are then looked up in one request: two requests to the directory for each chart, which is kept for an hour while the function stays warm. What is in the library is checked every time. The charts are the US ones (`CHART_COUNTRY`). The genres are Apple's top-level podcast genres, listed in `amplify/directory/genres.ts` and as the schema's `DirectoryGenre` enum, and named for the listener in `src/SearchScreen.tsx`. The chart endpoint (`/us/rss/toppodcasts/…/json`) is Apple's old RSS generator, which still answers but is no longer documented; if it goes, the query returns `directoryUnavailable` and search carries on working.
- The client's Search screen (`src/SearchScreen.tsx`, the Search tab) opens on the top shows over all, with a row of genres to browse. A search shows its results in place of the chart, and clearing the search goes back to the chart last browsed. Subscribing to a show from either goes through the same `subscribe` mutation as a pasted URL, with the result's feed URL, which the listener never sees. Results in the library show "Subscribed" and open the podcast.
- **Episode search** (client, `src/PodcastScreen.tsx`): the podcast screen's "Search episodes" box filters the list as it is typed to the titles with every word. A word matches from the start of a word, in any order, ignoring case, accents and apostrophes (`amplify/feeds/matchWords.ts`, shared with the backend). It searches only what the library has, the feed's newest 100 episodes, so it works offline. The words are kept while the listener visits one of the podcast's episodes.
- **Transcript search** (client, `src/Transcript.tsx`): once a transcript has loaded, its "Search the transcript" box shows only the cues with every word, by the same rule as episode search (`wordFinder` in `amplify/feeds/matchWords.ts`), counting the speaker as part of the cue, and marks each match. It says how many cues match. It searches only the transcript in memory, so it works offline once loaded. The words are kept while the episode's screen is open, through a change of pill, and forgotten when it is opened again.
- **Older episodes** (`searchEpisodes` query, `search-episodes` function, `amplify/feeds/searchEpisodes.ts`): "Search older episodes" under the list (or the keyboard's search key) fetches the podcast's feed afresh and searches all of it, titles and show notes (markup left out), returning the newest 50 matches without their notes, and whether there were more. Nothing is stored, so a feed of thousands still keeps only its newest. A feed that can't be fetched returns `feedUnavailable` rather than failing. It finds only what the feed still lists: some publishers trim theirs.
- **Keeping one** (`keepEpisode` mutation, `keep-episode` function, `amplify/feeds/keepEpisode.ts`): "Add" on a match fetches the feed again and stores that one episode, show notes included, under the same ID an ingest would give it. It is then an episode like any other (it plays, resumes, queues, downloads, and goes when the podcast is unsubscribed), listed with the podcast's episodes by date. Refreshes never remove it, but they look only at the feed's newest 100, so a later change to an older episode (a moved audio file, say) is not picked up.

## Offline

- **App shell** (`src/appShell.ts`, built to `/sw.js` from `src/serviceWorker.ts` by the plugin in `vite.config.ts`): a service worker, registered in the web app's production builds only (never in the iPhone app's), stores the page, every built script and style, and the files in `public/` when it installs. Pages come from the network while it answers in time and from the stored shell when it fails or keeps the page waiting two seconds (as on a phone just woken); the other shell files always come from the store. Each build's shell has its own version, and a new worker drops the old one's files.
- **Local copy** (`src/localCopy.ts`): the data API as the UI sees it keeps the last podcasts, latest episodes, and each opened podcast's episodes and listening state, plus the queue, in device storage (`localStorage`, under `tincan.device.`). Each list shows the copy at once, then the backend's answer. With no network the copy stands, and the list starts observing again once the browser says it is online. Signing out clears it.
- **Unsynced changes** (`src/listening.ts`): a position, played state or queue change that can't be saved waits on the device, through relaunches, and is sent again when the network comes back. An episode's changes go one at a time, oldest first, so a later one can't make an earlier one lose. Each save carries when the change was made (`changedAt` on `EpisodeState`); the update is conditional, so the backend keeps it only if it holds no change made later. The most recent change wins, by the devices' clocks, even when an older one made offline arrives after it (see `docs/adr/0001-most-recent-listening-change-wins.md`).
- **Sign-in**: a session that has expired with no network to renew it opens the app on the local copy, with no sign-in prompt; downloaded episodes play. Once online it is renewed, or, if it can't be, the app asks to sign in again and syncs once signed in.
- While offline the app says so, and episodes that aren't downloaded show as not available.
- **Download fallback** (`stageDownload` mutation, `stage-download` function, `amplify/downloads/stageDownload.ts`): when a publisher's host blocks direct download (no CORS), the client (`src/downloads.ts`) asks the backend for a temporary copy and shows "Preparing download…". The mutation returns at once (invoked asynchronously); the function streams the episode's own enclosure (http or https only) into a private S3 bucket in 8 MB parts, never holding it whole, and records a presigned link (1 hour) on a `DownloadStaging` record. The client watches that record by subscription, and reads it every 10 seconds in case an update is missed. A copy cut short by the host is not kept. The client then downloads, resumes and verifies the copy as it would the original; while its link works, a resume goes straight to the copy, and a link refused early is replaced by a fresh copy without asking. The bucket (made in `amplify/backend.ts`) blocks public access and allows the app's origins (production and `localhost:5173`) by CORS. The same function runs hourly and deletes copies over 23 hours old, so none outlasts a day; a 1-day lifecycle rule is the backstop. Staging records expire after a day. The client gives up after 16 minutes without an answer.

## In the background

This is the web app. The iPhone app's player is native ("Native code", below). A browser can suspend a page in the background, drop its network, or close it and load it afresh when the listener comes back. None of that can be stopped from a web page; the app is built to lose nothing by it. It no longer works round what only iOS did to a web page: a file that iOS paused while it loaded is now just paused.

- **Playing on after a pause** (`src/player.ts`): a file played again is played on as it is while its audio element still holds enough of it to play, however long the pause. One paused with the app in the background for a minute or more whose element no longer does (Safari may let go of it there, on a Mac as on iOS, by WebKit's source) is loaded afresh at once, at the same place. One played again that has not moved four seconds later is loaded afresh too, whoever pressed play.
- **A file that fails**: one that had been playing keeps its place and is tried again after 1, 4 and 10 seconds, at once if the network or the listener comes back first, and is shown as failed only after that. One that fails while paused is loaded again when next played. Play on the lock screen tries a failed episode again.
- **Not playing yet** (`src/player.ts`, `src/NowPlaying.tsx`): from play being pressed until the position first moves, the mini player and now playing show the episode as loading: Pause ringed by a spinner, and a status saying so to screen readers. The same goes for a file the player loads afresh, or tries again, by itself. A file that had played since it was loaded, played on, shows it only if it has not moved within a second, so a quick start shows nothing; the file loaded at launch, or one paused before it moved, shows it at once.
- **The last episode at launch** (`src/player.ts`, `src/SignedInApp.tsx`): the episode loaded when the app last closed is shown paused at its saved place, its file already loaded (the browser asked for no more than its metadata) from the stored copy if there is one and the stream otherwise, so it starts within a moment when played. If a stored copy turns up before it is played, play switches to that, at the same place. A file that fails before it is played shows nothing and saves nothing, and is loaded again when played.
- **The place** (`src/keptPlace.ts`): while an episode plays, where it has got to is kept on the device every five seconds, between the saves to the backend (one a minute). If the app is closed while playing, the next launch saves that place, as the change made when it was kept.
- **The screen** (`src/SignedInApp.tsx`): the screens the listener is on are kept while the app is hidden. A launch that follows, with the app never having shown again, opens on them; any other opens on Latest.
- **Behind a locked screen**: the OS media controls are told the position only when the OS would otherwise have it wrong (play, pause, a seek, a change of speed, drift), and the app draws nothing of the position moving on until it shows again.
- **The playback log** (`src/playbackLog.ts`, Settings): what the audio element, the page and the player did lately, for working out what went wrong in the background. It keeps 300 lines, each written to the device as it is recorded. Every line ends with the episode loaded, by its ID, as the player engine told it (`ep=none` when none is; no feed or enclosure URL goes in). A `stalled` line straight after another for the same episode is not added: the one before gains a count and the time of the latest. The player writes a line of its own for a pause nobody asked for (neither the app nor an OS control), as it does for each rescue. At each launch it says how the run before ended (the page told it was going; ended without a word, with when and where it was last known to be playing, the latest of a folded line; or paused or with nothing loaded), from that run's last line and the place it kept, and whether the screens were restored.

## Pipeline

There is one environment: `main` is production. Development uses the sandbox above. Work lands by pull request; nothing is committed to `main` directly.

- **CI** (GitHub Actions, `.github/workflows/ci.yml`): on every pull request and every push to `main`, runs `npm ci`, fails if that rewrote `package-lock.json`, then runs `npm run check` (lint, typecheck, tests) and `npm run build`. Any failure marks the check red.
- **CD** (AWS Amplify Hosting, `amplify.yml`): Amplify Hosting is connected to this repo's `main` branch. Every push to `main` (a merged pull request) starts a build that:
  1. runs the same lockfile check, `npm run check` and a trial `npm run build`. If either fails, the build stops and **nothing is deployed**, backend or frontend;
  2. deploys the backend (`npx ampx pipeline-deploy`, CloudFormation), which writes `amplify_outputs.json` for this build;
  3. publishes three files, and builds no client to publish: the retirement page (`site/index.html`), production's configuration (`amplify_outputs.json`, as the backend deploy wrote it), and `deployed-commit.txt` (the commit deployed, and the SHA-256 of that configuration; for signed iPhone builds). Failing to write the marker never stops the deploy.

  The web app is retired (`docs/adr/0003-the-iphone-app-is-the-only-client.md`). Its address shows the retirement page, which says that TinCan is now the iPhone app and loads nothing from anywhere else. On opening, it clears what the web app left in that browser: the service worker's registration and stored shell, the stored downloads, and the local records, sign-in included. Whatever is missing or refused there is passed over. The web app's service worker asks the network first for a page, so a browser that still has the web app stored is shown the page whenever it is online.

  Only `main` is connected. Do not connect other branches or turn on pull-request previews: each connected branch deploys its own backend.

  Build logs: AWS console → Amplify → TinCan → `main` → Deployments.

No secrets or personal details live in the repo; the alert address is an Amplify environment variable (see Alerts). Amplify reaches GitHub through its GitHub App, and builds run as the IAM role `AmplifyBackendDeploy-TinCan` (AWS managed policy `AmplifyBackendDeployFullAccess`).

## Node version

TinCan runs on Node 24, said in two places:

- **`.nvmrc`**, for everything that runs Node outside Lambda: your machine (`nvm use`), CI, the production build and the iPhone app's web build.
- **`BACKEND_NODE_VERSION`** in `amplify/runtime/runtime.ts`, for every Lambda function in the backend. `amplify/backend.ts` applies it once, as a rule over the whole backend: at synthesis, any function on an older Node is raised to it, Amplify's own included (its branch linker is fixed at Node 22 inside Amplify), and any function added later. No function definition names a runtime, so don't add one.

`amplify/runtime/runtime.test.ts` fails if the two differ.

**Moving to the next version**, when AWS emails that Lambda is ending support for this one: check that Lambda supports the new version (https://docs.aws.amazon.com/lambda/latest/dg/lambda-runtimes.html) and that the dependencies allow it, change both places, run `nvm install` and `npm install` (commit the lockfile it leaves), and `npm run check`. Deploy the sandbox (`npx ampx sandbox --once`) and invoke a function there before opening the pull request.

**What is still on an old version**, as AWS sees it (one region; TinCan's functions are only in us-east-1). Production's start `amplify-d1s9jkcv1hp6j9-`, the sandbox's `amplify-tincan-`; the others belong to other apps:

```sh
aws lambda list-functions --region us-east-1 --function-version ALL --output text --query "Functions[?Runtime=='nodejs22.x'].FunctionArn"
```

## iPhone app

The iPhone app is the same web code inside a native shell ([Capacitor](https://capacitorjs.com)), in `ios/`. Its web code is bundled, not loaded from the live web app. GitHub's macOS runners build it, and TestFlight delivers it, so no Mac is needed. Spec: `.scratch/tincan-iphone-app/spec.md`.

```sh
npm run build:iphone   # the web code for the shell, into dist-iphone/
npm run sync:iphone    # the same, then copied into ios/ (works on Linux)
```

- `build:iphone` is `vite build --mode iphone`. It leaves out the service worker, what a browser installs the web app from, and the new-version banner. `npm run build`, the web app's build, is unaffected.
- Sync writes `ios/App/CapApp-SPM/Package.swift`, which is committed: run `npm run sync:iphone` and commit the result after changing a Capacitor package or the minimum iOS version. Pull requests fail if it is out of date. The rest of what sync writes is git-ignored.
- After adding an npm package with `npm install <package>`, run `npm run postinstall`, then check `npm ci` works. Naming a package makes npm drop lockfile entries that `npm ci`, CI and the Amplify deploy need, after the repair on install has already run.

### Native code

JavaScript reaches native code only through the native bridge (`src/native/bridge.ts`). `src/iphoneServices.ts` gives `assembleIphoneServices` (`src/iphoneAssembly.ts`) the real bridge and Amplify, and the web app's build has none of it. Each part of the bridge has its own file there, its own Swift plugin, and its own fake beside `src/test/fakeNativeBridge.ts`.

- **The iPhone's player** (`src/iphonePlayer.ts`) takes what native code reports as the truth. It shows a control's effect at once, and passes over reports from before that command. iOS can end the web process alone, or take the window's memory back. The page that loads next then joins the player that is already playing. A command for an episode names it, and native code does nothing if it has moved on to another.
- **The listener's place** is stored on the phone by native code as it moves, whether or not JavaScript runs: every 5 s, at every pause, as the app goes to the background, and before another episode takes over. When JavaScript next runs, it passes each change to the listening store with the time it was made. One is removed from the phone only once the backend has answered. JavaScript saves no position of its own.
- **The playback log** (`src/iphoneLog.ts`) is copied from Settings and keeps 300 lines, as the web app's does. Native code's lines are put among JavaScript's by time, each with when it happened and its episode. They start with `native`.
- **Downloads** (`src/iphoneDownloads.ts`) are fetched by iOS, which carries on with the phone locked or the app not running, and kept by native code. A file comes straight from its host, so the download fallback isn't used. The player plays an episode's stored copy whenever it has one. If it is downloaded while its stream is loaded, that is from when it is next played, or when the stream runs out. The stored copy can be shorter than the stream, or the other way round: the place is kept, but one at or past the end of the file goes back to 5 s before it once played. If a download is cut off, as by closing TinCan from the app switcher, it is resumed when TinCan is next opened or the network returns. At launch, the files are checked against the records. One that finished is found, and one whose file has gone shows as lost. A removal that the app ended in the middle of is finished, and files with no record are deleted, unless a record may be missing. Damaged records are set aside and recovered, and never lead to a stored episode being deleted. Why this is our own Swift and not a plugin, what iOS doesn't promise, and everything that deletes a file, are in `docs/iphone/downloads.md`.
- **The sign-in tokens** (`src/iphoneSession.ts`) are kept in the phone's keychain, where iOS doesn't clear them as it can web storage. A keychain that can't be read is never taken for being signed out: the app opens on its saved library, and tries again. Cognito still ends a session, by default 30 days after sign-in. The tokens may stay on the phone after the app is deleted, so **sign out before deleting it**. More is in `docs/iphone/sign-in.md`.
- **An episode at an `http://` address** is asked for over `https://`. iOS refuses plain `http`, and browsers do the same for audio on an `https` page. A host with no `https` shows the message that the file can't be played. Why is in `docs/iphone/native-audio.md`.
- **The queue** is held by native code too. When an episode ends, native code starts the next one from its saved position, whether or not JavaScript runs. JavaScript gives it each new queue, but only once what is stored on the phone has been taken. Nor does it replace one that native code already had until the app knows what is queued. An episode that native code has taken since is left out, so an old queue can't bring it back. **A queue change made on another device while the phone is locked isn't seen until JavaScript next runs.** That is accepted. Native code stores each episode that ends, starts from the queue or is passed over on the phone as it happens, with the places. So when JavaScript next runs, even if the app has ended since, each one is marked played or leaves the queue, with the time that happened. A start past a file's end isn't an end. Why, and how an end could still be missed, is in `docs/iphone/listening-changes.md`.

The Swift is in `ios/App/App/`, and only the cloud builds compile it.

- `QueuePlayer.swift` plays the episode. There is one for as long as the app runs, whatever becomes of its window. `AudioPlugin.swift` lets JavaScript call it, and `AudioCommands.swift` decides which calls it takes up. `AudioSession.swift` is the app's use of the phone's audio. The app may play in the background (`UIBackgroundModes` in `Info.plist`).
- `LockScreen.swift` shows what is playing on the lock screen and in Control Center, and takes what is pressed there and on headphones, without JavaScript. Its skip buttons move by the intervals chosen in the app, which JavaScript gives native code as it starts and when one changes. `NowPlaying.swift` is what it shows. `Artwork.swift` decides which picture goes with it, and fetches it within limits. Its next button is on when there is a queued episode to move on to. **iOS may not draw it beside the skip buttons**: see `docs/iphone/native-audio.md`.
- `UpcomingQueue.swift` decides which episode is next after an end, a skip or a failure. Why Apple's player isn't left to move on by itself is in `docs/iphone/listening-changes.md`.
- `Interruptions.swift` decides what to do when a call, an alarm, Siri or another app takes the audio, or the output is lost. Playback pauses. After an interruption, it carries on by itself only if iOS says to. After lost headphones or Bluetooth, only the listener can play it, so it never moves to the phone's speaker by itself. What is still a guess until a phone shows it is in `docs/iphone/interruptions.md`.
- When a stream drops, native code loads it again from where it was, without JavaScript. `Recovery.swift` decides when, and when to give up. `Place.swift` keeps the episode's place meanwhile, tells a real end from a start past the end, and decides whether to play on after an end. `Failure.swift` tells a network failure from a file that can't be played, and describes it without its address.
- `Downloader.swift` has iOS's background transfers, and `DownloadsPlugin.swift` lets JavaScript use it. It is made as the app launches, with or without a window, as iOS can launch the app to report on a download. `DownloadStore.swift` keeps the records and files, in the app's support folder and out of backups, and decides what becomes of each. `DownloadRecords.swift` reads and writes the records, and recovers damaged ones. `ReportWait.swift` gives iOS time to report before anything is resumed. `DownloadAnswer.swift` tells an episode from an error page. `EpisodeSource.swift` picks the stored copy or the stream. The artwork is kept with the audio, for the lock screen with no network.
- `StoredChanges.swift` keeps the listening changes in a file that outlasts the app and a restart of the phone, and `ChangesPlugin.swift` gives them to JavaScript. Its format is in `docs/iphone/listening-changes.md`: read that before changing it, as a phone can hold changes from an earlier version.
- `PlaybackLog.swift` writes what the app and the player do in the playback log, as it happens, with or without JavaScript. Other Swift code writes its lines through it. `LogLine.swift` allows only values that can't hold an address. `LogFile.swift` keeps the lines, in a file of limited size, until JavaScript has stored them. `PlaybackEvents.swift` tells a stall, a recovery and the rest from the player's many changes.
- `RunHistory.swift` keeps what each run was doing, so that the next launch can say how it ended, if iOS said. `CrashReports.swift` adds what iOS reports of crashes, perhaps much later. More is in `docs/iphone/playback-log.md`.
- `TokenItem.swift` reads and writes the one keychain item that holds the sign-in tokens, and `TokensPlugin.swift` gives it to JavaScript's sign-in code. Neither may ever log what it holds.
- `TinCanViewController.swift` registers the plugins. Capacitor does not find ones in the app by itself.
- `ios/App/AppTests/` has the unit tests. How they run, and how to add a Swift file or a test, is in `docs/iphone/capacitor-and-swift.md`.

Notes for agents, with what the owner's iPhone did and how to run a check on it, are in [`docs/iphone/`](docs/iphone/README.md).

### Builds

| Workflow | Runs on | Does |
| --- | --- | --- |
| `iphone.yml` | every pull request | Compiles the app unsigned, and checks its name, bundle ID, device, minimum iOS, icon, background audio and contents. Also runs the Swift unit tests. Uses no secrets and no environment. |
| `iphone-release.yml` | push to `main`; the 1st and 15th of each month; by hand, from `main` or a `ticket/*` branch | Signs the app and uploads it to TestFlight. |
| `iphone-web.yml` | called by both | Builds and syncs the web code on Linux, and hands the result over. |

- **Runner**: `xcode-27`. The images named after macOS (`macos-26` and older) stop at Xcode 26, which can't build for iOS 27. It uses the image's default Xcode, so a scheduled build doesn't fail when an older one is removed.
- **Secrets** are in the `iphone-release` environment, which only `main` and `ticket/*` can use. Only the signing job names it. That job runs no npm, and each step is given only the secrets it uses. Logs are public, so what names the Apple account is masked in them. Never add a `pull_request` trigger to `iphone-release.yml`, or name the environment or a secret in the other two.
- **The switch**: signed builds are skipped, not failed, unless the repository variable `IPHONE_RELEASE_READY` is `true`. GitHub creates an environment that a job names but that doesn't exist, unprotected, so the variable is set only once the environment is complete. To turn signed builds off: `gh variable set IPHONE_RELEASE_READY --body false`. Turn them off before deleting or renaming the environment.
- **By hand**: Actions → iPhone release → Run workflow, then choose the branch. GitHub shows that button only once the workflow file is on `main`. A ticket branch must contain the file too.
- **Build number**: `<run number>.<attempt>`, so every upload is accepted, re-runs included. It comes from the workflow's own count: renaming or replacing `iphone-release.yml` would start it again from 1. If you do that, raise `MARKETING_VERSION` in the Xcode project too.
- **Production's configuration** (`amplify_outputs.json`) is made by the Amplify deploy and not committed. It holds no secrets, and the deploy publishes it as it was written. So `scripts/iphone/fetchProductionOutputs.ts` fetches it from the live site and needs no AWS access. A signed build without the configuration fails, and so does one where the file is already there. A pull request's build doesn't need it, and the app it makes is never installed. A ticket branch is never deployed, so its build uses production's current published configuration, without the wait below.
- **The wait, on `main`**: a build first waits, up to 40 minutes, until all of this is true (`scripts/iphone/deployed.ts`):
  1. The live `deployed-commit.txt` names a commit, and everything the backend is made from is the same at that commit, at this one and at every commit between. That is `amplify/`, and the files listed in `BACKEND_INPUTS`, such as `package-lock.json` and `amplify.yml`. Comparing only the two ends would miss a deploy between them that changed the backend but hasn't published yet, or failed before it could. This is why the job checks out the whole history.
  2. The live `amplify_outputs.json` is the one published with that marker: its SHA-256 is the marker's. Files from different deploys, as a cache can serve, don't pass.

  Only then is the file written, as it was fetched. A missing or malformed `deployed-commit.txt` never passes, even if the retirement page is served in its place. A change to `amplify.yml` is a change to the backend's inputs, so a build of the commit that changed what the deploy publishes waited for that deploy, and found its marker.
- **When the wait fails**, its message says which of these is not true. If the Amplify deploy fails, so does the iPhone build. So does a `[skip-cd]` push that changes anything in `BACKEND_INPUTS`, as it is never deployed, and so do later builds until a deploy includes it: redeploy `main`, then run the build again. A push that changes none of them, such as one to the screens or to documents only, needs no deploy of its own, so it and the scheduled builds still work.
- **Rollbacks**: don't start a signed build while Amplify is rolling production back. The marker changes only at the end of a deploy, so until then it still names the newer commit, though the backend may already be older. After a rollback, the check relies on Amplify clearing its CDN at each deploy, which has not been measured. An old copy of the marker could otherwise hide the rollback. Adding something to the address doesn't get past the CDN's copy.
- **Expiry**: a TestFlight build lasts 90 days, and the schedule makes a new one twice a month. **GitHub turns the schedule off after 60 days with no activity in a public repository**. The last build from before then still lasts up to 90 days. If that happens, re-enable it: Actions → iPhone release → Enable workflow, or `gh workflow enable iphone-release.yml`, then run it by hand.

### Setting up signed builds

These steps are done by hand, once. They need an active Apple Developer Program membership, `gh` signed in as the repo's owner, and OpenSSL. The script walks through all of them, checks what it is given, and can be run again. Open your browser before you start: if the script has to start it, it can wait until the browser is closed.

```sh
scripts/iphone/setup.sh
```

1. Accept any pending agreement, at developer.apple.com and in App Store Connect.
2. Register the bundle ID `com.brandontramos.tincan`.
3. Create the app record.
4. Create a team App Store Connect API key with the **Developer** role, the narrowest that can upload builds. Apple allows its file to be downloaded only once.
5. Create the Apple Distribution certificate. With no Mac, `openssl` makes the private key and the signing request, and Apple's portal turns the request into the certificate.
6. Create the App Store Connect provisioning profile.
7. Create a TestFlight internal group with automatic distribution, and add yourself. Install TestFlight on the iPhone.
8. The script creates the `iphone-release` environment, limited to `main` and `ticket/*`, and reads the limits back.
9. The script puts the six secrets in it: `IPHONE_CERTIFICATE_P12`, `IPHONE_CERTIFICATE_PASSWORD`, `IPHONE_PROVISIONING_PROFILE`, `APP_STORE_CONNECT_KEY`, `APP_STORE_CONNECT_KEY_ID`, `APP_STORE_CONNECT_ISSUER_ID`.
10. Last, the script checks the limits and secrets again and sets `IPHONE_RELEASE_READY` to `true`.

The script keeps the private key, the certificate, the profile and the API key in `~/.config/tincan-iphone/`, readable only by you. **Back that folder up somewhere private. Never copy it into the repo.** `.gitignore` covers these kinds of file, as a safety net.

`ITSAppUsesNonExemptEncryption` is `false` in `Info.plist`, so TestFlight doesn't ask about encryption for each build. That declares that the app uses only exempt encryption, such as HTTPS. Change it if that stops being true.

### Renewing

| What | Lasts | When it runs out |
| --- | --- | --- |
| Signing certificate | Until the date the script shows, normally a year | New builds can't be signed. |
| Provisioning profile | Until the date the script shows. It stops working when its certificate does. | New builds can't be signed. |
| API key | Until it is revoked | Builds can't be uploaded. |
| Apple membership | A year | No uploads, and TestFlight stops. |

From 30 days before the certificate expires, each signed build shows a warning. To renew it, the profile or both, run `scripts/iphone/setup.sh` again. It keeps whatever is good for another 30 days and walks through replacing the rest. A new certificate always needs a new profile. The old key and certificate are moved into a `replaced-…` folder. If Apple won't add a second certificate, revoke the old one first. Then start a build by hand to check the result.

To replace the API key (lost, leaked or revoked): revoke it in App Store Connect → Users and Access → Integrations, run the script again, and give it the new file, key ID and issuer ID.

## Alerts

Defined in `amplify/alerts/alerts.ts`, added to the backend at the end of `amplify/backend.ts`, and deployed by the pipeline with the rest of the backend. Both alerts email the owner through one SNS topic (`TinCan alerts`) with one email subscription.

- **Cost**: an AWS Budget emails when the account's actual spend this month passes **5 US dollars**. It watches the whole account, not only TinCan's resources.
- **Failures**: one CloudWatch alarm per backend function emails when it fails **2 or more times within 3 hours** (the function's `Errors` metric, in fixed 3-hour windows, so the hourly refresh failing three runs in a row always alerts). Every function made with `defineFunction` gets one (whether listed in `defineBackend` or only referenced by the data schema), so a function added later is covered with no further change. Amplify's own internal functions are not watched. The email names the function; its logs are in CloudWatch.

Configuration, read when the backend is synthesized (for the pipeline: AWS console → Amplify → TinCan → Hosting → Environment variables (older consoles: App settings → Environment variables), then redeploy `main`):

| Variable | Required | What |
| --- | --- | --- |
| `TINCAN_ALERT_EMAIL` | yes, for the pipeline | Address the alerts go to. Never committed. A pipeline deploy without it fails, so production never runs unwatched. |
| `TINCAN_MONTHLY_BUDGET_USD` | no | Cost alert threshold in US dollars. Default `5`. |

AWS emails a confirmation to `TINCAN_ALERT_EMAIL` after the first deploy that sets it (and again whenever the address changes). Nothing is delivered until the owner clicks **Confirm subscription** in it.

To change the failure threshold, edit `FAILURE_ALERT` (`failures`, `withinHours`) in `amplify/alerts/alerts.ts` and merge.

A sandbox gets no alerts unless `TINCAN_ALERT_EMAIL` is set in the shell that runs `npm run sandbox`; if it is, the sandbox gets its own copy of both alerts (a second budget on the same account).

## Create the owner's account in production

Same as for the sandbox, against the production user pool. Fetch the production outputs into a temporary folder (not the repo root, which holds the sandbox's):

```sh
APP_ID=d1s9jkcv1hp6j9
npx ampx generate outputs --app-id "$APP_ID" --branch main --out-dir /tmp/tincan-prod
POOL=$(node -p 'require("/tmp/tincan-prod/amplify_outputs.json").auth.user_pool_id')
```

Then run the `read`/`aws cognito-idp` commands from "Create the owner's account" above.

## Roll back to a previous commit

**Lasting rollback (preferred):** revert the bad commit(s) through a pull request. Merging it redeploys backend and frontend through the normal, checked pipeline.

```sh
git switch -c revert-<sha> origin/main
git revert <sha>              # a merged PR: git revert -m 1 <merge-sha>
git push -u origin HEAD && gh pr create --fill
```

**Immediate rollback:** redeploy a known-good commit while the revert is reviewed. It runs the same checks, then deploys that commit's backend and frontend. The next push to `main` deploys `main` again, so follow up with the revert above.

```sh
APP_ID=d1s9jkcv1hp6j9
aws amplify list-jobs --app-id "$APP_ID" --branch-name main --max-items 10 \
  --query 'jobSummaries[].[jobId,status,commitId,commitMessage]' --output table
aws amplify start-job --app-id "$APP_ID" --branch-name main --job-type RELEASE \
  --commit-id <good-sha> --commit-message "Roll back to <good-sha>"
```

The same is in the console: Amplify → TinCan → `main` → Deployments → pick a successful deployment → **Redeploy this version**.

Rolling back the backend reverts its CloudFormation resources. It does not restore data: if the bad commit removed a table or field, the data in it is gone.
