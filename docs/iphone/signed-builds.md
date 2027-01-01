# Builds

| Workflow | Runs on | Does |
| --- | --- | --- |
| `iphone.yml` | every pull request | Builds and syncs the web code on Linux. When needed, Macs run the Swift tests and compile the unsigned app to check its name, bundle ID, device, minimum iOS, icon, background audio and contents. Uses no secrets or environment. |
| `iphone-push.yml` | push to `main` or daily | Checks for app changes on pushes and for TestFlight renewals daily. |
| `iphone-release.yml` | request from the push or renewal check, or by hand from `main` or a `ticket/*` branch | Signs and uploads to TestFlight. Manual releases bypass the age check. |
| `iphone-web.yml` | called by `iphone.yml` and `iphone-release.yml` | Builds and syncs the web code on Linux and hands the result to Xcode. |

## Providers and release controls

- [Xcode Cloud](xcode-cloud.md) handles native PR checks and internal archives. GitHub Linux builds and validates the web client and manages dispatch, processing and listener distribution. Keep the GitHub `xcode-27` jobs and signing material for confirmed exhaustion.
- The protected `iphone-release` environment admits only `main` and `ticket/*`. Its jobs install no dependencies. The Apple dispatcher receives only the App Store Connect key and its identifiers. GitHub signing material is reserved for the fallback job. Keep release secrets and environments out of PRs and the web build.
- **The switch**: signed builds are skipped, not failed, unless the repository variable `IPHONE_RELEASE_READY` is `true`. GitHub creates an environment that a job names but that doesn't exist, unprotected, so the variable is set only once the environment is complete. To turn signed builds off: `gh variable set IPHONE_RELEASE_READY --body false`. Turn them off before deleting or renaming the environment.
- **By hand**: Actions → iPhone release → Run workflow, then choose the branch. GitHub shows that button only once the workflow file is on `main`. A ticket branch must contain the file too.

## When a push needs an archive

- [Build inputs](../../scripts/iphone/needsRelease.ts) distinguish native checks from releases. Linux compares the entire proposed merge with the PR base. Ordinary web and documentation PRs skip both Mac providers. Native tests, fixtures, project files, dependencies and build tooling request checks.
- On `main`, [the push check](../../scripts/iphone/releaseInputs.ts) compares with the last successful main release and verifies that a provider actually uploaded it. A failed release leaves its app changes pending. Renames count at both paths. The offline ad worker, native and client tests, docs and known tooling alone can skip immediately. Native app, project, dependency or archive changes under `ios/` go straight to release.
- For other changes Linux waits for compatible production settings, runs `npm run sync:iphone` and compares the names and contents of `public/`, `config.xml` and `capacitor.config.json` against the released `iphone-web` artifact. This catches shared modules under `amplify/` and changes to generated configuration. A backend-only change with identical app files needs no TestFlight build. Main releases keep these public files for 90 days. If the artifact has expired, the check accepts only an exact copy cached on main for that release run and attempt. The check requests a release if it lacks the history or cannot find either copy. A failed poll during the production wait is retried. Other API or production validation errors fail the check.
- The check looks for a newer eligible push run before the production wait, between retries and before requesting a release. A notes merge that skips Actions owns no check, so it cannot displace a pending app change. If a newer release reached signing and then failed, even a revert to the last green build requests a release because the failed run may already have uploaded.
- The push check and releases share a queue. Only the final job can dispatch `iphone-release.yml` on `main`. It has Actions write access, no checkout and no Apple credentials. The release builds its own fresh artifact. Use the **Check iPhone release** summary to see why a push skipped.

## Upload recovery and listener access

- After an uncertain result, check Apple before retrying. The backup uploader reports elapsed time and warns at ten minutes. See [upload recovery](builds-and-signing.md#reading-the-upload-log).
- The Owner group receives internal uploads. [Listener distribution](builds-and-signing.md#internal-listener-distribution-private-libraries-ticket-07) is enabled for eligible processed main builds. If only that step fails, retry the listener job alone.
- Apple assigns an integer from TinCan’s own sequence. The [fallback](xcode-cloud.md#shared-quota) uses that sequence as a prefix. The listener cutoff always refers to the GitHub release run, independent of the Apple number.

## Production configuration and deployment wait

- **Production's configuration** (`amplify_outputs.json`) is made by the Amplify deploy and not committed. It holds no secrets, and the deploy publishes it as it was written. So `scripts/iphone/fetchProductionOutputs.ts` fetches it from the live site and needs no AWS access. A release build without the configuration fails, and so does one where the file is already there. The standard pull request workflow (`iphone.yml`) compiles the app unsigned without that configuration and skips installation. A ticket branch is never deployed, so its release build uses production's current published configuration, without the wait below.
- **The wait, on `main`**: a build first waits, up to 40 minutes, until all of this is true (`scripts/iphone/deployed.ts`):
  1. The live `deployed-commit.txt` names a commit, and everything the backend is made from is the same at that commit, at this one and at every commit between. That is `amplify/`, and the files listed in `BACKEND_INPUTS`, such as `package-lock.json` and `amplify.yml`. Comparing only the two ends would miss a deploy between them that changed the backend but hasn't published yet, or failed before it could. This is why the job checks out the whole history.
  2. The live `amplify_outputs.json` is the one published with that marker: its SHA-256 is the marker's. Files from different deploys, as a cache can serve, don't pass.

  Only then is the file written, as it was fetched. A missing or malformed `deployed-commit.txt` never passes, even if the retirement page is served in its place. A change to `amplify.yml` is a change to the backend's inputs, so a build of the commit that changed what the deploy publishes waited for that deploy, and found its marker.
- **When the wait fails**, its message says which of these is not true. If the Amplify deploy fails, so does the iPhone build. So does a `[skip-cd]` push that changes anything in `BACKEND_INPUTS`, as it is never deployed, and so do later builds until a deploy includes it: redeploy `main`, then run the build again. A push that changes none of them, such as one to the screens or to documents only, needs no deploy of its own, so it and the scheduled builds still work.
- **Rollbacks**: don't start a signed build while Amplify is rolling production back. The marker changes only at the end of a deploy, so until then it still names the newer commit, though the backend may already be older. After a rollback, the check relies on Amplify clearing its CDN at each deploy, which has not been measured. An old copy of the marker could otherwise hide the rollback. Adding something to the address doesn't get past the CDN's copy.
- **Expiry**: TestFlight builds last 90 days. At 09:23 UTC daily, Check iPhone release requests a build if the last successful main release is at least 45 days old or none exists. It uses the upload job’s completion time, so a later listener retry cannot extend the window. Manual main builds, push releases and renewals reset the clock. Ticket builds and failed releases do not. If GitHub cannot return the history, check the failed job before the next daily attempt.
- **Inactivity**: GitHub disables schedules after 60 days without activity in a public repository. Re-enable Check iPhone release with `gh workflow enable iphone-push.yml`. Run iPhone release manually on main if a new build is needed immediately.

## Setting up signed builds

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

## Renewing

| What | Lasts | When it runs out |
| --- | --- | --- |
| Signing certificate | Until the date the script shows, normally a year | New builds can't be signed. |
| Provisioning profile | Until the date the script shows. It stops working when its certificate does. | New builds can't be signed. |
| API key | Until it is revoked | Builds can't be uploaded. |
| Apple membership | A year | No uploads, and TestFlight stops. |

From 30 days before the certificate expires, each signed build shows a warning. To renew it, the profile or both, run `scripts/iphone/setup.sh` again. It keeps whatever is good for another 30 days and walks through replacing the rest. A new certificate always needs a new profile. The old key and certificate are moved into a `replaced-…` folder. If Apple won't add a second certificate, revoke the old one first. Then start a build by hand to check the result.

To replace the API key (lost, leaked or revoked): revoke it in App Store Connect → Users and Access → Integrations, run the script again, and give it the new file, key ID and issuer ID.
