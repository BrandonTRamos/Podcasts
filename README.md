# TinCan

[Find code and callers](docs/agents/navigation.md) · [Targeted tests](docs/tests.md) · [Architecture diagrams, data flows and tables](docs/architecture.html) (download and open locally)

TinCan gives each listener a private library. The [iPhone app](docs/iphone/overview.md) wraps React and TypeScript (Vite) in a native shell. The [web app is retired](docs/adr/0003-the-iphone-app-is-the-only-client.md). AWS Amplify Gen 2 provides Cognito, AppSync and DynamoDB.

**Production:** AWS Amplify Hosting app `TinCan`, id `d1s9jkcv1hp6j9`, us-east-1. Its address, https://main.d1s9jkcv1hp6j9.amplifyapp.com, shows the retirement page ([docs/pipeline.md](docs/pipeline.md)).

## Prerequisites

Use Node 24 ([.nvmrc](.nvmrc)) with npm 11. No AWS account is needed to search, test or build locally.

```sh
nvm install  # once, then nvm use in a new shell
npm ci
```

When changing dependencies, follow the [lockfile repair steps](docs/iphone/capacitor-and-swift.md#npm-a-trap). Some Amplify bundles leave the lockfile inconsistent even on npm 11. The [postinstall repair](scripts/repair-lockfile.cjs) writes npm’s resolved tree, but a named install can finish rewriting it afterwards. Commit the verified lockfile.

## Start the sandbox (backend)

Configure AWS credentials for your own account and check `aws sts get-caller-identity` first.

Each developer gets a personal cloud sandbox: a private copy of the backend in your AWS account.

```sh
npm run sandbox                  # deploy, then watch amplify/ and redeploy on change
npx ampx sandbox --once          # deploy once and exit
npx ampx sandbox delete          # tear it down
```

Deploying writes `amplify_outputs.json` at the repo root. The client reads it at startup. It is git-ignored.

## Create a listener's account

Sign-up is disabled, so an account is made by hand: follow [docs/accounts.md](docs/accounts.md).

## Run the app locally

A look at the iPhone app's screens in a desktop browser, so a change to a screen or a style can be seen without a build on the phone. With the sandbox deployed:

```sh
npm run dev
```

Open the printed URL and sign in with an account in the sandbox's user pool ([docs/accounts.md](docs/accounts.md)). Each account sees its own library. For an existing shared backend, follow [the migration procedure](docs/library-migration.md) before onboarding anyone.

The page is the iPhone app's, put together as the iPhone app is, with the real sign-in and data against the sandbox, but over the stand-in native bridge that the tests use (`src/lookAtTheScreens.ts`, over `src/test/fakeNativeBridge.ts`). So what it can't do:

- **Play**: pressing play shows the player's screens, and nothing is heard. Now playing stays loading, at 0:00.
- **Download**: nothing is fetched or kept. A download asked for stays in progress until it is cancelled.
- **Stay signed in through a reload**: the stand-in keychain is in memory. Sign in again.
- **Anything else native code does**: the lock screen, interruptions, the playback log's native lines.

None of it is in a build: `scripts/iphone/clientBuilds.test.ts` fails if the dev entry or a stand-in is in the iPhone app's.

## Checks

Run [focused tests](docs/tests.md#select-a-test) while editing. The full checks are

```sh
npm run lint        # oxlint: its correctness and suspicious rules, no `any`, and every promise and switch case handled (.oxlintrc.json). Then file sizes (scripts/sourceSize.ts)
npm run typecheck   # client, scripts/, Vite and Vitest config, and amplify/ backend
npm test            # all Vitest projects, once
npm --silent run check  # lint, types and Vitest
npm run build       # iPhone web bundle
npm run test:watch  # tests in watch mode
```

## More

- [docs/accounts.md](docs/accounts.md): **creating a listener's account**, in a sandbox and in production. Sign-up is disabled, so this is the only way in.
- [docs/tests.md](docs/tests.md): the three Vitest projects and the Swift tests, and what each fakes.
- [docs/feeds.md](docs/feeds.md): subscribing, ingesting a feed, chapters and transcripts, refreshing, the Latest list, unsubscribing and OPML import.
- [docs/search.md](docs/search.md): searching for podcasts, episodes and transcripts, top shows, and older episodes.
- [docs/offline.md](docs/offline.md): the local copy, unsynced changes, and sign-in with no network.
- [docs/pipeline.md](docs/pipeline.md): **CI and the deploy**, the Node version, and **rolling back**.
- [docs/alerts.md](docs/alerts.md): the cost and failure alerts.
- [docs/iphone/overview.md](docs/iphone/overview.md): **the iPhone app**: its web build, sync, and a tour of the native code.
- [docs/iphone/signed-builds.md](docs/iphone/signed-builds.md): the workflows that build and release it, setting up signing, and **"Renewing"** a certificate or profile.
- [docs/iphone/README.md](docs/iphone/README.md): notes for agents on what the code doesn't show.
