# Tests

## Select a test

Use Node 24 and `npm ci` from the root. The [Vitest projects](../vitest.config.ts) are `client`, `backend` and `builds`. Pass a file, a project, or a file and test name. For example,

```sh
npm --silent test -- src/LatestDays.test.tsx -t midnight
npm --silent test -- --project backend
npm --silent exec -- vitest related --run amplify/feeds/unsubscribe.ts --project backend
```

`related` follows imports. It can miss a bridge callback, a file read from disk or a UI reached through a fake. Check the test count and search names with `rg -n '^\s*(describe|it|test)[.(]' FILE`. Use `--reporter=verbose` on a narrow rerun for full case names.

## Full checks

`npm --silent run check` keeps diagnostics and the summary, including skipped tests. It runs lint, types and all Vitest projects. Run `npm run build` separately. Remove `--silent` for npm’s own messages. Keep [CI](../.github/workflows/ci.yml) as the authority for the full sequence, including lockfile verification, the [artifact handoff](../scripts/iphone/receive_test.py) and both [local audio suites](../scripts/adSkipping/README.md#verify-locally). None of these checks deploy the app.

The [regression audit](regression-history.md) maps past failures to their guards and records the misses. Keep the examples small. For asynchronous failures, hold a reply or a write, trigger the second action, then release the first one. Advance fake time explicitly after the action settles. [Lint](../.oxlintrc.json) checks for floating work, missing awaits on assertions, disabled tests and [clocks that tick with wall time](../scripts/testRules.mjs). Vitest also checks that each test actually makes an assertion, including in shared helpers.

On Linux, install FFmpeg with FFprobe, libmp3lame and Flite, then run the same complete Vitest check as CI.

```sh
TINCAN_FULL_TESTS=1 npm --silent run check
python3 -B scripts/iphone/receive_test.py
bash scripts/iphone/setup.test.sh
```

The full run compares the discovered suites with files under `src`, `amplify` and `scripts`, and fails on any skipped or pending case. Leave the flag unset for filtered runs and for machines without the media tools. The certificate check uses disposable issuers in a temporary home. It cannot issue or upload a build.

## WebKit

Run [the phone layout checks](../tests/phone/layout.spec.ts) with Node 24. The first command installs the browser. The [CI workflow](../.github/workflows/ci.yml) installs its Linux system dependencies too.

```sh
npx playwright install webkit
npm run test:phone
```

The test build uses the app’s real HTML, React components and styles with a [synthetic entry point](../src/test/phone.tsx). All requests are served from memory or blocked. Tests supply top and bottom safe-area insets, check hit targets before Playwright can scroll them into view and sample actual pixels for the WebKit blank-cover failure. This does not exercise iOS system controls, native decoding or physical audio output.

## Client

`src/**/*.test.{ts,tsx}` runs in jsdom. Drive the rendered `App` through Testing Library. The UI uses [Services](../src/services.ts) for data, playback, downloads and the device.

[Production](../src/iphoneServices.ts) and [fakeIphoneServices](../src/test/fakes.ts) use the same [assembly](../src/iphoneAssembly.ts). The former uses Amplify and the native bridge for playback, downloads, sign-in and logging. Tests use an in-memory backend and device. Keep the [fake bridge](../src/test/fakeNativeBridge.ts) across page relaunches but rebuild services each time. [Session tests](../src/IphoneSession.test.tsx) also exercise real Amplify sign-in with a fake bridge and Cognito.

## Backend

`amplify/**/*.test.ts` invokes handlers with events in Node. [Setup](../amplify/test/setup.ts) refuses real network access. [Fakes](../amplify/test/fakes.ts) model conditional HTTP 304s and the request table stream. Use [fixture feeds](../amplify/test/fixtures).

Factories in `amplify/feeds/`, `amplify/directory/` and `amplify/episodeFiles/` take a store. `amplify/functions/*/handler.ts` supplies the [AppSync store](../amplify/feeds/amplifyFeedStore.ts). CDK template assertions cover [budget, alarms and email](../amplify/alerts/alerts.test.ts) and [Lambda runtime consistency with the Node pin](../amplify/runtime/runtime.test.ts).

## Builds

`scripts/**/*.test.ts` runs in Node. The [real Vite build](../scripts/iphone/clientBuilds.test.ts) uses synthetic configuration if none exists. Suites cover the published site, retirement page, deployment marker, release inputs, source sizes and navigation. Hook tests use a temporary repository with stand-ins for Graphify and npm.

## Swift

[The Linux check](../scripts/nativeProject.test.ts) parses the Xcode project, verifies that Swift files are compiled by the correct targets and checks AppTests scheme selection and audio fixture membership.

[AppTests](../ios/App/AppTests) isolates logic from Apple’s device and audio APIs. Run on macOS, separately from npm. For relevant PRs [the native workflow](../.github/workflows/iphone.yml) routes to [Xcode Cloud](iphone/xcode-cloud.md#validation) with [GitHub fallback for confirmed quota exhaustion](iphone/xcode-cloud.md#shared-quota). See [target membership and fixtures](iphone/capacitor-and-swift.md#swift-unit-tests-ticket-05).
