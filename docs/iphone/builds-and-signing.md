# Runners, signing and upload (ticket 01, checked 2026-11-28)

**All of this now works with Apple** (2026-11-29). Ticket 01's comments have the runs: signed builds 2.1 to 5.1, from `main` by hand, from a push to `main` and from a `ticket/*` branch. All of them were uploaded, and 2.1 and 5.1 were installed. The certificate and profile expire on 2027-11-29. Where something below says it was not tried with Apple, it was written before that.

- An Apple Distribution certificate has critical extensions that OpenSSL doesn't know, so `openssl verify` needs `-ignore_critical` (`scripts/iphone/setup.sh`).
- If no browser is open, `setup.sh` can stop after opening a link, until the browser it started is closed. Open the browser first.
- A build waits only if the backend's inputs differ (before ticket 07 of "the iPhone app only", also the web build or the live page). One after a push that changes none of them goes ahead at once. A build that had to wait was first seen on 2026-12-07: build 25.1, of `80a07f1`, which changed the backend, waited 6 minutes for the deploy, then took the configuration and was uploaded. A scheduled one has been seen too: run 16, on 2026-12-02, succeeded.

## Backup macOS runners

See [Xcode Cloud](xcode-cloud.md) for the primary provider. The manual signing and upload instructions below cover the GitHub backup.
- Use **`xcode-27`**: arm64, macOS 27, generally available since 2026-10-15. It is a standard runner. https://github.blog/changelog/2026-10-15-xcode-27-runner-image-generally-available
- `macos-latest` and `macos-26` stop at Xcode 26.6 and the iOS 26.5 SDK. They can't build for iOS 27.
- Image 20261123.0387: Xcode 27.0, **27.1 (default)** and 27.2, with the iOS 27.0, 27.1 and 27.2 SDKs. It also has iOS simulators. https://github.com/actions/runner-images/blob/main/images/macos/xcode-27-arm64-Readme.md
- Older Xcodes are removed over time, so nothing pins one (a pin would break the scheduled build one day).
- Simulator trouble reported on this image: https://github.com/actions/runner-images/issues/15334 and /15000 (the iOS 27.1 runtime has only the iPhone Duo: use 27.0 or 27.2).

## Signing without a Mac
- `openssl` makes an RSA 2048 key and a signing request. Apple's portal turns that into an Apple Distribution certificate. Community guides on Linux report that it works (https://gist.github.com/jcward/d08b33fc3e6c5f90c18437956e5ccc35). Apple's page describes only Keychain Access. **It worked for the owner.**
- Only the Account Holder or an Admin can make a distribution certificate. An individual member is the Account Holder: https://developer.apple.com/help/account/certificates/certificates-overview
- Profile type: App Store Connect. It holds exactly one certificate: https://developer.apple.com/help/account/provisioning-profiles/create-an-app-store-provisioning-profile
- Manual signing. Team and profile reach only the App target, through `TINCAN_TEAM_ID` and `TINCAN_PROVISIONING_PROFILE`, which `project.pbxproj` refers to. Passing Xcode's own setting names on the command line applies them to the Swift packages too, which can't have a profile.
- Capabilities that need an entitlement (the keychain sharing group, for example) may need to be turned on for the bundle ID, and then a new profile. An app's own default keychain access and `UIBackgroundModes` don't.
- Keychain on the runner: on this image, unlocking one with a non-empty password fails. An empty password works: https://github.com/actions/runner-images/issues/14837

## Upload
- A team API key with the **Developer** role is enough to upload. Apple lists Account Holder, Admin, App Manager and Developer, and supports altool, Transporter and Xcode: https://developer.apple.com/help/app-store-connect/manage-builds/upload-builds
- Creating the key (its file can be downloaded only once): https://developer.apple.com/documentation/appstoreconnectapi/creating-api-keys-for-app-store-connect-api
- Uploads need Xcode 26 or later. No iOS 27 SDK rule had been announced: https://developer.apple.com/news/upcoming-requirements/
- Automatic distribution in an internal group; builds last 90 days: https://developer.apple.com/help/app-store-connect/test-a-beta-version/add-internal-testers

### Reading the upload log

**Upload to TestFlight** starts one upload. Each minute it reports how long the command has been running. The one warning at ten minutes draws attention to a long wait. It does not stop or retry the upload, or change the signing job's 60-minute limit. Elapsed time tells you nothing about bytes transferred. A successful exit confirms only that the upload command completed. The separate listener job checks Apple's processing result for eligible builds.

On failure or cancellation, check the exact version and build privately in App Store Connect before any retry. Apple may already have the build. Re-running signing can upload another one.

The Python 3 supervisor uses only the standard library. It drains both output streams privately and keeps at most the first 16 KiB of each in memory for diagnosis. It writes no diagnostic file or artifact. On failure it recognizes only explicit error records pairing `ITMS-90161` with an invalid provisioning profile or `ITMS-90035` with an invalid signature. Other formats and errors outside that window get generic guidance. Never paste raw uploader output into a public log or issue.

## Internal listener distribution (private libraries, ticket 07)

**Enabled for TinCan on main.** For a fresh installation, start with distribution off. Leave the repository variable `IPHONE_LISTENER_FIRST_RUN` unset until ticket 09 verifies isolation and the first safe release. The administrator's existing internal group keeps automatic distribution of every upload, including experimental ticket builds. The workflow never changes that group or invites anyone.

### Preparation and verification for ticket 09

1. In TinCan's TestFlight tab, keep the administrator's group as it is. Prepare a separate, empty [internal group](https://developer.apple.com/help/app-store-connect/test-a-beta-version/add-internal-testers/) named **TinCan Listeners**. Clear **Enable automatic distribution**. Verify it has no previous builds, including shared-library builds, and no testers.
2. Save that group's App Store Connect resource ID as the `IPHONE_LISTENER_GROUP_ID` secret in the existing `iphone-release` GitHub environment. Use the ID of the verified TinCan group from [List beta groups](https://developer.apple.com/documentation/appstoreconnectapi/get-v1-betagroups). Keep IDs, responses and keys private. This alone enables nothing.
3. After isolation is verified on a safe `main` build, set `IPHONE_LISTENER_FIRST_RUN` to its positive **workflow run number** (for build `52.2`, use `52`). This is a lower bound, including on retries. Only new uploads are assigned. Run a fresh release from the verified `main` revision and check the exact version and build in both groups. Verify ticket builds remain administrator-only. Never lower the bound to include an older release. Unset the variable before a rollback or to pause future assignments. This does not revoke existing builds.
4. Before any invitation, check [app access](https://developer.apple.com/help/app-store-connect/manage-your-team/edit-access-to-apps/). Use **Marketing**, TinCan only, without **Access to Reports** or **Certificates, Identifiers & Profiles**. Marketing can manage internal testing, so use it only for trusted listeners. Keep them out of the all-builds group. A TinCan login is separate. No external group, beta review or review credentials are involved.

### What the release checks

For Apple, the dispatcher verifies the exact source commit, build ID, version and Owner availability. It passes the GitHub run and attempt separately. For GitHub uploads, the signing job checks the archive’s number against the prefix, run and attempt. The listener job receives the verified build number and marketing version. Signing cleanup runs immediately, within the existing 60-minute Mac job.

**Verify and distribute to listeners** runs on Linux with the existing Developer team key, a [short-lived token](https://developer.apple.com/documentation/appstoreconnectapi/generating-tokens-for-api-requests) per request and the pinned listener group ID. It rechecks eligibility, then [looks up the build](https://developer.apple.com/documentation/appstoreconnectapi/get-v1-builds) for up to 90 minutes. It waits through missing and processing results, temporary connection failures, throttling and server errors. Only one unexpired, `VALID` TinCan iOS build matching the archive version and build number qualifies.

The job checks the group’s app, ID, name, internal status and all-builds setting. It checks for existing access before [granting the group access through the build](https://developer.apple.com/documentation/appstoreconnectapi/post-v1-builds-_id_-relationships-betagroups). After HTTP 408, 429 or a server error, it can retry the write once, only after waiting and confirming the build is still absent. After a successful write or a lost response, it retries only reads. An HTTP 409 can indicate a duplicate. If the next successful read shows no access, the job reports a conflict. Success requires reading back the exact group/build relationship. Group lookup and assignment each have a five-minute budget within the 110-minute job. Logs show status changes and five-minute progress updates without account identifiers or raw responses.

### Recover without another upload

This procedure requires a successful signing job and a separate listener job. If **Upload to TestFlight** succeeded but **Remove the signing files** failed, GitHub skips listener distribution. **Do not re-run failed jobs** in that case. That would repeat signing and upload. Investigate cleanup and check the exact build and listener access privately in App Store Connect. Also check Apple’s records before acting if signing was cancelled or the upload outcome is uncertain.

1. In Actions → iPhone release, open the original run. Confirm **Xcode Cloud archive and TestFlight** or **Sign and upload** succeeded and the exact version and build are still intended for listeners. Runs on the same branch queue so that a tooling-only push cannot cancel an app release. Leave superseded builds alone and avoid retrying while another release is active.
2. Check that build privately in App Store Connect. If Apple is still processing, wait. For an access or group error, resolve the reported issue first. Stop on failed, invalid, expired or mismatched builds. Cancellation during assignment can leave access in place.
3. [Re-run just the job](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/re-run-workflows-and-jobs#re-running-a-specific-job) **Verify and distribute to listeners**. GitHub retains the successful signing job’s outputs even though the attempt increases. Confirm the job reports listener access for the original version and build. Re-running all jobs, signing again or starting a new workflow can upload another build.

These checks use Apple's [OpenAPI specification](https://developer.apple.com/sample-code/app-store-connect/app-store-connect-openapi-specification.zip) (4.6.1) and simulated releases. Ticket 09 must verify the key's access, actual settings and build selection before onboarding.

## GitHub
- A job that names an environment that doesn't exist creates it, unprotected: https://docs.github.com/en/actions/how-tos/deploy/configure-and-manage-deployments/manage-environments
- Branch limits are matched against `GITHUB_REF`. On a pull request that is `refs/pull/N/merge`, so it never matches: https://docs.github.com/en/actions/reference/workflows-and-actions/deployments-and-environments
- Schedules in a public repo are turned off after 60 days with no repository activity: https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#schedule
- A pull-request run checks out the branch **merged with its base**, not the branch itself.

## Production's configuration

Before a signed build uses the published configuration, [deployed.ts](../../scripts/iphone/deployed.ts) checks production’s model metadata against [the fields the client selects](../../src/modelFields.ts). A missing field can fail while Amplify constructs a subscription, before any screen appears. Keep new model selections in the shared lists. This guard checks field availability on ticket builds as well as main. It cannot verify the behavior of a resolver or every change to a field’s type.

**Since ticket 07 of "the iPhone app only" (2026-12-07)**, the web app is retired (ADR 3), and the deploy publishes the configuration itself. A signed build fetches `amplify_outputs.json` from the live site, and on `main` takes it only once `deployed-commit.txt` shows that production's backend is its commit's and the file's SHA-256 is the marker's (`scripts/iphone/deployed.ts`). Tested against temporary git repositories and a stand-in for the site, with the files made by `amplify.yml`'s own commands. Seen in production by ticket 08 of that work: the signed build that ticket 07's merge started took its configuration from the published file and reached the phone.

- Publishing the file from `amplify.yml` was rejected at first only because it changed what the web app deployed. With no web app, that reason is gone, and it needs no AWS access in the workflow.
- The marker is still needed: after a backend-only push, the old configuration is still published until the new backend is deployed, and after too, unless the configuration changed.
- The CDN ignores the query string (measured 2026-11-28), so adding one doesn't get a fresh copy. Missing files answered 404 with the web app's page as the body. Since ticket 07, they answer 404 with the retirement page as the body (seen by tickets 08 and 15).

What was true before, kept as history and no longer in the code:
- The live bundle held all of `amplify_outputs.json`, and a script read it back out without running it.
- Building commit fccd1d1 here with that configuration gave the live page and script byte for byte. An ubuntu runner matched the live page too. A signed build compared the page it built with the live one.
- Considered and not used then: `ampx generate outputs` (needs AWS access); a copy in a GitHub variable (goes stale, silently, when the data model changes).
- The marker held the page's SHA-256 in place of the configuration's.

## Debugging Swift through the cloud

For the primary workflow, open the TinCan Checks status on the PR head. The Build Tests log contains the unsigned compile and app inspection in `ci_pre_xcodebuild.sh`. The Tests tab lists the Swift results. Check both the build and test phases when a fixture is missing.

### GitHub backup measurements (tickets 02 onwards)
- The pull-request compile job runs `xcodebuild -quiet`, so its log is only warnings and errors.
- Measured clean compile: 31 s and 36 s of `xcodebuild`. From the run being created to the compile job finishing, including the Linux job: 105 s and 113 s.
- A deliberate error went red (exit code 65), and the log showed `SceneDelegate.swift:14:38: error: ...`.
- Pushing again cancels the earlier run of `iphone.yml` on the same PR.
- A signed build of a ticket branch (Actions → iPhone release → Run workflow) needs three things: the owner's setup finished, the workflow on `main`, and the workflow in the branch.

## What the probe measured on `xcode-27` (2026-11-28, Xcode 27.1, Swift 6.4, OpenSSL 4.1.0)
- **altool** 27.0.5: `--help` documents `--upload-app -f <file>` and `--upload-package <file>`, both without a deprecation note, with `--api-key`, `--api-issuer` and `--p8-file-path`. It doesn't list the older `--type` and `--file`. `--upload-package --wait` waits for Apple's processing. Uploads with `release.sh` work.
- **exportArchive**: `method` accepts `app-store-connect`. `destination`, `signingStyle` and `manageAppVersionAndBuildNumber` are still there. Exporting works.
- **Build settings**: the two TINCAN_ settings reach the App target (`DEVELOPMENT_TEAM`, `PROVISIONING_PROFILE_SPECIFIER`), and so does `CURRENT_PROJECT_VERSION=12.1`. With a made-up profile, `release.sh archive` stopped at "No profile for team", for the App project, with no complaint about a Swift package. The real profile works.
- **.p12 files**: macOS 27 imported both OpenSSL's default encryption and the older SHA1/3DES. The setup script uses the older one, which is the one tested through `release.sh`.
- **Apple's intermediate certificates**: the runner has two named "Apple Worldwide Developer Relations Certification Authority". The setup script also puts the right one in the .p12.
- **Masking** works: the made-up team, profile and certificate names print as `***`.
- **Simulator**: the Release build, with production's configuration, opened on an iOS 27 simulator and showed the sign-in screen. The home screen showed the tin-can icon and the name TinCan. Sign-in itself was not tried. The step (build, boot, launch and screenshots) took 6 min 13 s. A simulator can't show locked-screen behaviour.
- **codesign through `release.sh certificate`** (empty keychain password, key partition list, search list) works without a prompt, and the signature verifies. It was a throwaway certificate whose authority was first trusted with `sudo security add-trusted-cert`. Without that trust, `codesign` gives `errSecInternalComponent`, which looks like a keychain problem but isn't one.
