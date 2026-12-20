# TinCan

[Architecture guide](docs/architecture.html) · Download and open the HTML file in a browser for system diagrams, data flows and the table inventory.

A podcast player with a private library per account: an iPhone app around web code ("iPhone app", below). The web app is retired, and the iPhone app is the only client (`docs/adr/0003-the-iphone-app-is-the-only-client.md`). React + TypeScript client (Vite), AWS Amplify Gen 2 backend (Cognito, AppSync + DynamoDB). See `.scratch/tincan-podcast-app/spec.md`.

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

## Create a listener's account

Sign-up is disabled. For internal listeners, follow the [rollout and onboarding checks](docs/iphone/onboarding.md) first. Only use temporary access once the listener can install a build with first-login setup. Never change an established listener’s password during onboarding.

In a private Bash shell with tracing off, select **one** outputs file. For a fresh sandbox, use a controlled test inbox and the outputs just written by that sandbox. For production, skip the sandbox command and follow [production selection](#create-a-listeners-account-in-production).

```sh
OUTPUTS="$PWD/amplify_outputs.json"
```

### Verify the target and create the account

Use this entire procedure for either environment, in the same shell. Stop on any failed command or mismatch. Confirm the AWS identity, region, pool and app client independently against the intended deployment and the build the listener will install.

```sh
set +x
aws sts get-caller-identity
read -r REGION POOL CLIENT < <(node -e '
  const { aws_region, user_pool_id, user_pool_client_id } = require(process.argv[1]).auth
  const target = [aws_region, user_pool_id, user_pool_client_id]
  if (!target.every(value => typeof value === "string" && /^\S+$/.test(value))) process.exit(1)
  console.log(...target)
' "$OUTPUTS")
aws cognito-idp describe-user-pool --region "$REGION" --user-pool-id "$POOL" \
  --query 'UserPool.[Arn,Name,Policies.PasswordPolicy]'
aws cognito-idp describe-user-pool-client --region "$REGION" --user-pool-id "$POOL" \
  --client-id "$CLIENT" --query 'UserPoolClient.[UserPoolId,ClientId,ClientName]'
```

Verify the listener’s identity and control of the email through a trusted channel. Check for an existing account.

```sh
read -r -p 'Verified email: ' EMAIL
aws cognito-idp admin-get-user --region "$REGION" --user-pool-id "$POOL" --username "$EMAIL"
```

Proceed only on `UserNotFoundException` for that verified address. Stop on any other error or match. For an existing pending invitation, follow [reissuing temporary access](docs/iphone/onboarding.md#reissuing-temporary-access). Never transfer an alias. Generate a unique temporary password in a password manager. Meet the verified pool policy with at least eight characters, uppercase and lowercase letters, a number and a symbol, with no whitespace. The [AWS CLI file input](https://docs.aws.amazon.com/cli/latest/userguide/cli-usage-parameters-file.html) reads the password from the pipe. The subshell discards it on exit.

```sh
(
  unset TEMPORARY
  IFS= read -r -s -p 'Temporary password: ' TEMPORARY || exit 1
  echo
  test -n "$TEMPORARY" || exit 1
  printf '%s' "$TEMPORARY" | aws cognito-idp admin-create-user --region "$REGION" \
    --user-pool-id "$POOL" --username "$EMAIL" --temporary-password file:///dev/stdin \
    --user-attributes Name=email,Value="$EMAIL" Name=email_verified,Value=true \
    --message-action SUPPRESS
) && aws cognito-idp admin-get-user --region "$REGION" --user-pool-id "$POOL" --username "$EMAIL"
```

Verify the enabled account, subject, email, verified flag and `FORCE_CHANGE_PASSWORD` status against the creation result. Deliver temporary access and its validity window privately to the verified listener. Only the listener chooses their personal password at sign-in and checks the empty library. Keep credentials, identifiers and raw output out of logs and tickets.

## Run the app locally

A look at the iPhone app's screens in a desktop browser, so a change to a screen or a style can be seen without a build on the phone. With the sandbox deployed:

```sh
npm run dev
```

Open the printed URL and sign in with an account in the sandbox's user pool ("Create a listener's account", above). Each account sees its own library. For an existing shared backend, follow [the migration procedure](docs/library-migration.md) before onboarding anyone.

The page is the iPhone app's, put together as the iPhone app is, with the real sign-in and data against the sandbox, but over the stand-in native bridge that the tests use (`src/lookAtTheScreens.ts`, over `src/test/fakeNativeBridge.ts`). So what it can't do:

- **Play**: pressing play shows the player's screens, and nothing is heard. Now playing stays loading, at 0:00.
- **Download**: nothing is fetched or kept. A download asked for stays in progress until it is cancelled.
- **Stay signed in through a reload**: the stand-in keychain is in memory. Sign in again.
- **Anything else native code does**: the lock screen, interruptions, the playback log's native lines.

None of it is in a build: `scripts/iphone/clientBuilds.test.ts` fails if the dev entry or a stand-in is in the iPhone app's.

## Checks

```sh
npm run lint        # oxlint: its correctness and suspicious rules, and no `any` (.oxlintrc.json)
npm run typecheck   # client, scripts/, Vite and Vitest config, and amplify/ backend
npm test            # all tests, once
npm run check       # all three
npm run test:watch  # tests in watch mode
```

## Tests

Two seams, one per deployable, and the builds themselves, run as three Vitest projects (`vitest.config.ts`). The iPhone app's Swift has unit tests of its own, which run only on GitHub (below):

- **client** (`src/**/*.test.{ts,tsx}`, jsdom): renders `<App>` and drives it as a user would with Testing Library. The UI reaches the backend, the player, downloads and the device only through the `Services` interface in `src/services.ts`. In production `src/iphoneServices.ts` assembles the services, through `assembleIphoneServices`: `amplifyServices()` for the backend, and the iPhone app's player, downloads, sign-in and log over the native bridge. Tests assemble them with `fakeIphoneServices` (`src/test/fakes.ts`), which calls the same `assembleIphoneServices` over a `FakeNativeBridge`, which stands in for native code and outlasts the page, with in-memory fakes of the backend and the device. Build the services again for each relaunch a test makes. `src/IphoneSession.test.tsx` gives `iphoneServices` itself a fake bridge, to run Amplify's own sign-in over a fake Cognito.
- **backend** (`amplify/**/*.test.ts`, node): invokes function handlers with an event. Real network access is refused by `amplify/test/setup.ts`. Tests fake outbound HTTP with `fakeHttp` and the data store with `fakeFeedStore` (both in `amplify/test/fakes.ts`; the fake store also plays the request table's stream), and use fixture feeds from `amplify/test/fixtures/`. The fake HTTP answers conditional requests with 304 as a real server would. Handlers are built by factories in `amplify/feeds/`, `amplify/directory/` and `amplify/episodeFiles/` that take the store; `amplify/functions/*/handler.ts` wires in the real one (`amplifyFeedStore.ts`, the AppSync data API).
- **builds** (`scripts/**/*.test.ts`, node): runs the client's one real Vite build and checks what it leaves on disk, built with a made-up configuration when there is none. One checks what the deploy publishes, and the retirement page. Others make a git history and run `amplify.yml`'s marker command in it, to check what counts as production being this commit. No test deploys anything or uses the network.
- **Swift** (`ios/App/AppTests/`): tests what can be told apart from Apple's audio and app classes. `npm run check` doesn't run them. `iphone.yml` does, on macOS, when a pull request can affect the app or native tests. More is in "Native code" below, and [`docs/iphone/capacitor-and-swift.md`](docs/iphone/capacitor-and-swift.md) has how to add one.

`amplify/alerts/alerts.test.ts` (backend project) synthesizes the alerts into a CloudFormation template with the CDK's `Template` assertions and checks the budget, the alarms and the email subscription; it deploys nothing. `amplify/runtime/runtime.test.ts` does the same for the backend's Node version rule, and checks it against `.nvmrc`.

## Feeds

Subscribing returns at once and finishes in the background; the client learns the outcome through data subscriptions.

- **Subscribe** (`subscribe` mutation, `amplify/feeds/subscribe.ts`): refuses URLs that are not http or https, says if the feed is already in the library, and otherwise records a pending `SubscribeRequest` and returns it. Requests expire after a day (DynamoDB time to live).
- **Ingest** (`ingest-feed` function, `amplify/feeds/ingestFeed.ts`): triggered by the `SubscribeRequest` table's stream for each new request (wired in `amplify/backend.ts`, up to 4 requests at once). It fetches and parses the feed. A bad feed marks the request `unreachable`, `notAFeed` or `failed`, and nothing is added to the library. A good feed adds the podcast, marks the request `subscribed`, then ingests the newest `FIRST_INGEST_EPISODE_LIMIT` episodes (100; set in `amplify/functions/ingest-feed/resource.ts`). Episode IDs derive from the podcast and the item's GUID (or enclosure URL), so ingesting the same feed again creates no duplicates.
- **Chapters and transcripts**: from each item the parser takes its `podcast:chapters` address, and the address and kind (`json`, `webvtt`, `srt` or `text`) of one `podcast:transcript`: the best kind, in that order, and of two of one kind the first. The kind comes from the tag's type, or failing that the address's ending; HTML and kinds it can't tell are ignored, as are addresses that aren't absolute http or https. Both addresses are secrets, like the feed's: never logged, and never asked for by the client.
- **Published chapters** (`publishedChapters` query, `published-chapters` function, `amplify/episodeFiles/`): given an episode's ID, fetches the chapters file its feed points to, which the browser can't (most hosts don't allow it), and reads it (`readPublishedChapters.ts`). It answers `found`, `none` (no file, no such episode, or fewer than two usable chapters; nothing is fetched without a file) or `unavailable` (unreachable, an error status, over 1 MB, or over 10 seconds). Nothing is kept: each call fetches again. The fetch (`fetchFile.ts`) is shared by the files an episode's feed points to: http and https only, a 10-second limit, a size limit from the caller, never throws, and returns nothing holding the address. The client remembers what it finds, and "none", in memory for the last 50 episodes asked about, until signing out (`src/sessionMemory.ts`), and uses them in now playing before show-notes chapters (`src/chapterSources.ts`).
- **Transcripts** (`transcript` query, `transcript` function, `amplify/episodeFiles/`): given an episode's ID, fetches the transcript its feed points to with the same shared fetch, up to 10 MB, and reads it as what it is, whatever the feed called it (`readTranscript.ts`): WebVTT (by its header), the Podcasting 2.0 JSON format (an object with a list of `segments`), SRT (by its timing lines), and anything else as plain text, one cue for each paragraph. A web page or XML document (a server's error page) has no cues. The kind the feed gave is not used to read it. Passages from one speaker that follow one another are joined into cues of a few sentences (a cue ends where the speaker changes, at the first sentence end after 200 characters, or before passing 500); plain text's paragraphs are the publisher's own, and not joined. It answers `found`, `none` (no transcript, no such episode, or no cues; nothing is fetched without one) or `unavailable` (unreachable, an error status, over 10 MB or 10 seconds, or cues coming to over 1 MB as JSON, well under AppSync's 5 MB limit on a handler's answer). The client learns whether an episode has a transcript from its kind, never its address, asks for it only when Transcript is chosen on the episode's screen (`src/Transcript.tsx`), and remembers it in memory for the last 3 episodes asked about.
- The client (`src/LibraryScreen.tsx`) shows "Checking the feed…" while the request is pending, then opens the podcast or shows the error.
- **Refresh** (`refresh-feeds` function, `amplify/feeds/refreshFeeds.ts`): EventBridge Scheduler sends a fixed hourly event for every library. The `refreshPodcast` mutation checks the caller's Cognito sub before fetching a single subscription (invoked asynchronously, so the mutation returns at once). Each feed is fetched with a conditional GET (`If-None-Match` / `If-Modified-Since` from the stored `etag` / `lastModified`); a feed the server says is unchanged is written nothing. A changed feed's newest `EPISODE_LIMIT` items (the same 100) are stored: new episodes are added, and an episode whose audio URL (or any other field) changed is updated in place under the same ID. Then the podcast's details, version and `lastFetchedAt` are written. A podcast whose `feedReaderVersion` is behind `FEED_READER_VERSION` (`amplify/feeds/parseFeed.ts`) is fetched in full once, whatever its server says, and the version is written last; raising the number is how a change to what is taken from feeds reaches episodes already stored. A failing feed records `lastFetchError` on its podcast (once, not every hour) and the run carries on; an unexpected failure is recorded as `failed` and makes the run fail after the others are done.
- **Latest episodes** use the existing `listEpisodesByDate` index. Trusted writes copy the podcast's `listenerId` into both `Episode.listenerId` and `Episode.listing`. AppSync authorizes reads and live changes by `listenerId`. The iPhone queries its own `listing` partition by descending `publishedAt` until it has 50 episodes or runs out of pages. Undated episodes stay out of the index. The verified migration must set both fields on existing episodes, including older saved episodes, because reads never change them.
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

- **Local copy** (`src/localCopy.ts`): the data API as the UI sees it keeps the last podcasts, latest episodes, and each opened podcast's episodes and listening state, plus the queue, in device storage (`localStorage`, under `tincan.device.`). Each list shows the copy at once, then the backend's answer. With no network the copy stands, and the list starts observing again once the browser says it is online. Signing out clears it.
- **Unsynced changes** (`src/listening.ts`): a position, played state or queue change that can't be saved waits on the device, through relaunches, and is sent again when the network comes back. An episode's changes go one at a time, oldest first, so a later one can't make an earlier one lose. Each save carries when the change was made (`changedAt` on `EpisodeState`); the update is conditional, so the backend keeps it only if it holds no change made later. The most recent change wins, by the devices' clocks, even when an older one made offline arrives after it (see `docs/adr/0001-most-recent-listening-change-wins.md`).
- **Sign-in**: a session that has expired with no network to renew it opens the app on the local copy, with no sign-in prompt; downloaded episodes play. Once online it is renewed, or, if it can't be, the app asks to sign in again and syncs once signed in.
- While offline the app says so, and episodes that aren't downloaded show as not available.

## Pipeline

There is one environment: `main` is production. Development uses the sandbox above. Work lands by pull request; nothing is committed to `main` directly.

- **CI** (GitHub Actions, `.github/workflows/ci.yml`): on every pull request and every push to `main`, runs `npm ci`, fails if that rewrote `package-lock.json`, then runs `npm run check` (lint, typecheck, tests) and `npm run build`. Any failure marks the check red.
- **CD** (AWS Amplify Hosting, `amplify.yml`): Amplify Hosting is connected to this repo's `main` branch. Every push to `main` (a merged pull request) starts a build that:
  1. runs the same lockfile check, `npm run check` and a trial `npm run build`. If any fails, the build stops and **nothing is deployed**, backend or published site;
  2. deploys the backend (`npx ampx pipeline-deploy`, CloudFormation), which writes `amplify_outputs.json` for this build;
  3. publishes three files, and builds no client to publish: the retirement page (`site/index.html`), production's configuration (`amplify_outputs.json`, as the backend deploy wrote it), and `deployed-commit.txt` (the commit deployed, and the SHA-256 of that configuration; for signed iPhone builds). Failing to write the marker never stops the deploy.

  The web app is retired (`docs/adr/0003-the-iphone-app-is-the-only-client.md`). Its address shows the retirement page, which says that TinCan is now the iPhone app and loads nothing from anywhere else. On opening, it clears what the web app left in that browser: the service worker's registration and stored shell, the stored downloads, and the local records, sign-in included. Whatever is missing or refused there is passed over. The web app's service worker asks the network first for a page, so a browser that still has the web app stored is shown the page whenever it is online.

  Only `main` is connected. Do not connect other branches or turn on pull-request previews: each connected branch deploys its own backend.

  Build logs: AWS console → Amplify → TinCan → `main` → Deployments.

No secrets or personal details live in the repo; the alert address is an Amplify environment variable (see Alerts). Amplify reaches GitHub through its GitHub App, and builds run as the IAM role `AmplifyBackendDeploy-TinCan` (AWS managed policy `AmplifyBackendDeployFullAccess`).

## Node version

TinCan runs on Node 24, said in two places:

- **`.nvmrc`**, for everything that runs Node outside Lambda: your machine (`nvm use`), CI, the deploy's checks and the iPhone app's build of its web code.
- **`BACKEND_NODE_VERSION`** in `amplify/runtime/runtime.ts`, for every Lambda function in the backend. `amplify/backend.ts` applies it once, as a rule over the whole backend: at synthesis, any function on an older Node is raised to it, Amplify's own included (its branch linker is fixed at Node 22 inside Amplify), and any function added later. No function definition names a runtime, so don't add one.

`amplify/runtime/runtime.test.ts` fails if the two differ.

**Moving to the next version**, when AWS emails that Lambda is ending support for this one: check that Lambda supports the new version (https://docs.aws.amazon.com/lambda/latest/dg/lambda-runtimes.html) and that the dependencies allow it, change both places, run `nvm install` and `npm install` (commit the lockfile it leaves), and `npm run check`. Deploy the sandbox (`npx ampx sandbox --once`) and invoke a function there before opening the pull request.

**What is still on an old version**, as AWS sees it (one region; TinCan's functions are only in us-east-1). Production's start `amplify-d1s9jkcv1hp6j9-`, the sandbox's `amplify-tincan-`; the others belong to other apps:

```sh
aws lambda list-functions --region us-east-1 --function-version ALL --output text --query "Functions[?Runtime=='nodejs22.x'].FunctionArn"
```

## iPhone app

The iPhone app is TinCan's web code inside a native shell ([Capacitor](https://capacitorjs.com)), in `ios/`. It is bundled in the app, not loaded from a server. GitHub's macOS runners build it, and TestFlight delivers it, so no Mac is needed. Spec: `.scratch/tincan-iphone-app/spec.md`.

```sh
npm run build          # the web code for the shell, into dist-iphone/
npm run sync:iphone    # the same, then copied into ios/ (works on Linux)
```

- `build` is the client's one build, `vite build`, into the folder that `capacitor.config.json` names. It has no service worker, manifest or home-screen icons, and none of `npm run dev`. The loading screen copies its drawing from `src/icon.svg`, the drawing of the app's icon.
- **In the background** (`src/SignedInApp.tsx`, `src/player.ts`): the screens the listener is on are kept while the app is hidden. A launch that follows, with the app never having shown again, opens on them; any other opens on Latest. While the app is hidden, the screens draw nothing of the position moving on.
- Sync writes `ios/App/CapApp-SPM/Package.swift`, which is committed: run `npm run sync:iphone` and commit the result after changing a Capacitor package or the minimum iOS version. Pull requests fail if it is out of date. The rest of what sync writes is git-ignored.
- After adding an npm package with `npm install <package>`, run `npm run postinstall`, then check `npm ci` works. Naming a package makes npm drop lockfile entries that `npm ci`, CI and the Amplify deploy need, after the repair on install has already run.

### Native code

JavaScript reaches native code only through the native bridge (`src/native/bridge.ts`). `src/iphoneServices.ts` gives `assembleIphoneServices` (`src/iphoneAssembly.ts`) the real bridge and Amplify. Each part of the bridge has its own file there, its own Swift plugin, and its own fake beside `src/test/fakeNativeBridge.ts`.

- **The iPhone's player** (`src/iphonePlayer.ts`) takes what native code reports as the truth. It shows a control's effect at once, and passes over reports from before that command. iOS can end the web process alone, or take the window's memory back. The page that loads next then joins the player that is already playing. A command for an episode names it, and native code does nothing if it has moved on to another.
- **The listener's place** is stored on the phone by native code as it moves, whether or not JavaScript runs: every 5 s, at every pause, as the app goes to the background, and before another episode takes over. When JavaScript next runs, it passes each change to the listening store with the time it was made. One is removed from the phone only once the backend has answered. JavaScript saves no position of its own.
- **The playback log** (`src/iphoneLog.ts`) is copied from Settings and keeps 300 lines. Native code's lines are put among JavaScript's by time, each with when it happened and its episode. They start with `native`.
- **Downloads** (`src/iphoneDownloads.ts`) are fetched by iOS, which carries on with the phone locked or the app not running, and kept by native code. A file comes straight from its host. The player plays an episode's stored copy whenever it has one. If it is downloaded while its stream is loaded, that is from when it is next played, or when the stream runs out. The stored copy can be shorter than the stream, or the other way round: the place is kept, but one at or past the end of the file goes back to 5 s before it once played. If a download is cut off, as by closing TinCan from the app switcher, it is resumed when TinCan is next opened or the network returns. At launch, the files are checked against the records. One that finished is found, and one whose file has gone shows as lost. A removal that the app ended in the middle of is finished, and files with no record are deleted, unless a record may be missing. Damaged records are set aside and recovered, and never lead to a stored episode being deleted. Why this is our own Swift and not a plugin, what iOS doesn't promise, and everything that deletes a file, are in `docs/iphone/downloads.md`.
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
| `iphone.yml` | every pull request | Builds and syncs the web code on Linux. When needed, Macs run the Swift tests and compile the unsigned app to check its name, bundle ID, device, minimum iOS, icon, background audio and contents. Uses no secrets or environment. |
| `iphone-release.yml` | push to `main`; the 1st and 15th of each month; by hand, from `main` or a `ticket/*` branch | Checks the push for iPhone changes before signing and uploading to TestFlight. Manual and scheduled releases always build when enabled. |
| `iphone-web.yml` | called by both | Builds and syncs the web code on Linux, and hands the result over. |

- **Runner**: `xcode-27`. The images named after macOS (`macos-26` and older) stop at Xcode 26, which can't build for iOS 27. It uses the image's default Xcode, so a scheduled build doesn't fail when an older one is removed.
- **Secrets** are in the `iphone-release` environment, which only `main` and `ticket/*` can use. Only the signing job and the separate Linux listener job name it. Neither installs dependencies. Each step receives only the secrets it uses. Logs are public, so what names the Apple account is masked in them. Never add a `pull_request` trigger to `iphone-release.yml`, or name the environment or a secret in the other two.
- **The switch**: signed builds are skipped, not failed, unless the repository variable `IPHONE_RELEASE_READY` is `true`. GitHub creates an environment that a job names but that doesn't exist, unprotected, so the variable is set only once the environment is complete. To turn signed builds off: `gh variable set IPHONE_RELEASE_READY --body false`. Turn them off before deleting or renaming the environment.
- **By hand**: Actions → iPhone release → Run workflow, then choose the branch. GitHub shows that button only once the workflow file is on `main`. A ticket branch must contain the file too.
- **Mac checks and automatic releases** share [one filter](scripts/iphone/needsRelease.ts). Linux compares the PR base with the proposed merge, or both ends of a push to `main`. Changes limited to documentation, PR checks, upload diagnostics, listener tooling, their tests or the filter skip both Mac jobs and TestFlight. No skip tags are needed. Linux checks and Amplify still run.
- **When in doubt, build.** App code (including app logs), native tests, dependencies, the shared web build, archive and backend still trigger builds. So do unknown paths and missing history. The PR workflow always starts so GitHub can report both required Mac checks even when it skips them.
- **Upload progress** shows elapsed time each minute and warns once at ten minutes. Completion means the upload command succeeded. If it fails or stops, [check App Store Connect before any retry](docs/iphone/builds-and-signing.md#reading-the-upload-log).
- **Internal listeners**: the administrator keeps all uploads. [Listener distribution](docs/iphone/builds-and-signing.md#internal-listener-distribution-private-libraries-ticket-07) is off until isolation is verified. Only eligible, processed `main` uploads go to the separate group. If Apple is slow after upload, [retry only the listener job](docs/iphone/builds-and-signing.md#recover-without-another-upload) for that same build.
- **Build number**: `<run number>.<attempt>`, so every upload is accepted, re-runs included. It comes from the workflow's own count: renaming or replacing `iphone-release.yml` would start it again from 1. If you do that, raise `MARKETING_VERSION` in the Xcode project too.
- **Production's configuration** (`amplify_outputs.json`) is made by the Amplify deploy and not committed. It holds no secrets, and the deploy publishes it as it was written. So `scripts/iphone/fetchProductionOutputs.ts` fetches it from the live site and needs no AWS access. A release build without the configuration fails, and so does one where the file is already there. The standard pull request workflow (`iphone.yml`) compiles the app unsigned without that configuration and skips installation. A ticket branch is never deployed, so its release build uses production's current published configuration, without the wait below.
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

## Create a listener's account in production

Keep existing logins unchanged during upgrades. Before creating a new account, complete the [rollout and onboarding checks](docs/iphone/onboarding.md), including availability of a verified build with first-login setup. In a private Bash shell with tracing off, verify the AWS identity and production app and branch. Fetch fresh outputs into a separate directory. Stop on any error.

```sh
unset OUTPUTS
aws sts get-caller-identity
APP_ID=d1s9jkcv1hp6j9
PROD_DIR=$(mktemp -d) &&
  npx ampx generate outputs --app-id "$APP_ID" --branch main --out-dir "$PROD_DIR" &&
  OUTPUTS="$PROD_DIR/amplify_outputs.json"
```

Continue at [Verify the target and create the account](#verify-the-target-and-create-the-account) in this shell. Use all three blocks, including the private password pipe. Keep `OUTPUTS` pointed at production throughout.

## Roll back to a previous commit

**Lasting rollback (preferred):** revert the bad commit(s) through a pull request. Merging it redeploys the backend and the published site through the normal, checked pipeline.

```sh
git switch -c revert-<sha> origin/main
git revert <sha>              # a merged PR: git revert -m 1 <merge-sha>
git push -u origin HEAD && gh pr create --fill
```

**Immediate rollback:** redeploy a known-good commit while the revert is reviewed. It runs the same checks, then deploys that commit's backend and publishes its site. The next push to `main` deploys `main` again, so follow up with the revert above.

```sh
APP_ID=d1s9jkcv1hp6j9
aws amplify list-jobs --app-id "$APP_ID" --branch-name main --max-items 10 \
  --query 'jobSummaries[].[jobId,status,commitId,commitMessage]' --output table
aws amplify start-job --app-id "$APP_ID" --branch-name main --job-type RELEASE \
  --commit-id <good-sha> --commit-message "Roll back to <good-sha>"
```

The same is in the console: Amplify → TinCan → `main` → Deployments → pick a successful deployment → **Redeploy this version**.

Rolling back the backend reverts its CloudFormation resources. It does not restore data: if the bad commit removed a table or field, the data in it is gone.
