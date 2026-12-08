# 01: iPhone pipeline skeleton

**What to build:** The existing web app, unchanged in what it does, bundled inside a native shell, built and signed in the cloud with no Mac, and installed on the owner's iPhone through TestFlight. No native audio or downloads yet: playback is still the web player. This proves the toolchain end to end and is kept. (Spec: Shape, Delivery; stories 1 to 4.)

**Blocked by:** none

**Status:** done

**Human steps:** in Apple's developer and App Store Connect portals: accept any pending agreements, register the bundle ID, create the app record, create the App Store Connect API key, create the signing certificate and profile, add the owner as an internal tester. On the phone: install TestFlight and the build. In GitHub: create the `iphone-release` environment and put the secrets in it. Stop and say exactly what is needed at each. A script that walks the owner through them is welcome.

- [x] The repo has a native iPhone project: name TinCan, bundle ID `com.brandontramos.tincan`, the tin-can icon, iPhone only, minimum iOS 27
- [x] The iPhone build bundles the web code and leaves out the service worker, the home-screen install pieces and the new-version banner; the web build is unchanged
- [x] Every pull request gets an unsigned compile-only iPhone build that uses no secrets, and a compile failure marks it red
- [x] A push to `main` produces a signed build and uploads it to TestFlight
- [x] The owner can start a signed build by hand from `main` or a `ticket/*` branch; nothing on `pull_request` can reach the secrets
- [x] A scheduled build keeps a TestFlight build inside the 90-day expiry
- [x] Signing secrets are in the `iphone-release` environment, limited to `main` and `ticket/*`; nothing Apple-related is committed
- [x] The owner installs the build from TestFlight on the iPhone, opens it, signs in and sees the library
- [x] The web app's deploy still works and `npm run check` is green
- [x] The README records how the iPhone pipeline works, what was done by hand, and how to renew the certificate and key when they expire
- [x] Recorded under `## Comments`: whether the native project can be synced on Linux or only on the runner, how the certificate was made without a Mac, how long a clean build takes, and how long from push to installable on the phone

## Comments

### 2026-11-28: everything that does not need the Apple account

The owner's Apple membership is pending, so nothing exists in Apple's portals, and no GitHub environment, secret or variable has been made. Only the owner steps below are left, so the status is `ready-for-human` until they are done. Ticked criteria were shown to be met. The rest are open, and why is below.

**Measured**

- **Sync**: the native project syncs on Linux, here and on GitHub's Ubuntu runner. `cap add ios` worked on Linux too. The macOS job only compiles, and runs no npm. CI fails if the committed project is not what sync makes.
- **Clean build time**: 31 s and 36 s for `xcodebuild` (unsigned, Release, empty build folder, `xcode-27` runner, Xcode 27.1), in two runs. From the workflow run being created to the compile job finishing, including the Linux job: 105 s and 113 s.
- **Unsigned build**: compiles on GitHub's macOS runner. The app it makes is checked there: name TinCan, bundle ID, iPhone only, minimum iOS 27.0, the icon, the web code, and no service worker or web app manifest.
- **A compile failure goes red**: a deliberate Swift error (commit 49461b0, reverted in 763ec89) failed the check with exit code 65. Its log named the file, line and mistake.
- **Web build unchanged**: all 10 files of `npm run build` are byte for byte what they were before this ticket, and, after merging, what the integration branch builds. No existing package changed version in the lockfile, and `npm ci` leaves it unchanged. The deploy now also publishes `deployed-commit.txt` beside them (next section). The Amplify deploy itself has not run with this change: that happens on merge to `main`.
- **Configuration**: an Ubuntu runner rebuilt this branch's web app, then still the same as production's, with the configuration read from the live web app. The page came out byte for byte the same as the live one. Here, so did the script. The page check worked too: a pull request's merged code, which differed from production, kept waiting and never matched. A review then found that this check alone passes too soon after a backend-only push (next section). With the web app unreachable, the script fails and writes no file. It won't replace an `amplify_outputs.json` that is already there.
- **In a simulator** (iOS 27, unsigned Release build, production's configuration): the app opens to TinCan's sign-in screen. The home screen shows the tin-can icon and the name TinCan. Nobody signed in. This is not the iPhone.
- **Signing steps on the runner**, through `release.sh`, with a throwaway certificate and a made-up profile, not Apple's:
  - The certificate imports, and `codesign` uses its key without a prompt. The signature verifies once the runner trusts the throwaway authority. The first try failed with `errSecInternalComponent` because it did not.
  - The team, profile and build number reach the App target. With the made-up profile, the archive stops at "No profile for team", with no complaint about the Swift packages. That is as far as it can go without Apple.
  - The made-up account names print as `***`. The clean-up removes the keychain.
- **Upload command**: matches what `altool --help` lists in Xcode 27.1. The older options first used here are not listed, and were replaced. It has not been run.
- **shellcheck** 0.11.0 (warnings and errors): the only finding in the scripts is a false alarm in the wizard template's library, which is left as it is.
- **Tests**: `npm run check` (645 tests) and `npm run build` pass here on the merged code. Two earlier runs here had failures while other work was loading this computer: 3 tests, then 4. The second run's were three timeouts and one failed assertion in a large-file test. The first run's errors were not kept. Those tests passed on GitHub, and in later runs here, one of them limited to 4 CPUs.

**Decisions**

- **Runner**: `xcode-27`, generally available since 2026-10-15. The `macos-26` image stops at the iOS 26.5 SDK.
- **Capacitor 8.6.3** with Swift Package Manager. iOS 27 as the minimum needs Swift tools 6.4, which is set in `capacitor.config.json`. The storyboard of Capacitor's template is removed, because with it iOS makes a second web view controller on each launch (Capacitor issue 8723).
- **Production's configuration**: read back out of the live web app's script, which already serves all of it to every visitor. This needs no AWS access, and the script is parsed, not run. On `main`, a signed build first waits until production is shown to be its commit, backend included (next section). A signed build without the configuration fails. Not used: AWS credentials for `ampx generate outputs` (more access than needed), a copy kept in GitHub (it goes stale, silently, when the data model changes), and publishing the file from the deploy (it changes what the web app serves).
- **Signed job**: skipped until the repository variable `IPHONE_RELEASE_READY` is `true`. The setup script sets that last, after reading back from GitHub the environment's branch limits and the names of all six secrets. Pull requests use separate workflow files, which name no secret and no environment. Workflow tokens can only read the repo's contents. Only the signing job gets secrets, each step gets only its own, and that job runs no npm.
- **Build number**: `<run number>.<attempt>`, so re-runs are accepted too.
- **Encryption**: `ITSAppUsesNonExemptEncryption` is `false`, so TestFlight doesn't ask about each build. The owner should confirm that: the app uses only HTTPS and standard sign-in.

**How the certificate is made without a Mac**: `openssl` makes the private key and the signing request, and Apple's portal makes the certificate from the request. `scripts/iphone/setup.sh` walks through it. It was checked against a made-up certificate authority. **Whether Apple accepts the request is not measured.**

**Setup script**: only dry-run, with stand-ins for `gh`, `curl` and the browser, and a made-up certificate authority. It never contacted Apple or changed anything in GitHub. Shown: the order (environment, branch limits, secrets, then the variable), and that the variable is not set when GitHub refuses a secret, when the environment allows an extra branch, or when the owner says no at the end. Re-runs keep what is good. A certificate near its expiry gets a new key and needs a new profile.

**Not measured, and open**

- The signed build: signing with a real certificate and profile, and the export.
- The upload, and delivery by TestFlight.
- Push to installable on the phone, in minutes.
- Installing it, opening it, signing in and seeing the library on the iPhone.
- The `iphone-release` environment and its limits, as GitHub enforces them.
- The triggers of the signed workflow: push, schedule and by hand. None can run before the workflow is on `main`.
- **The schedule has a gap.** It makes a build twice a month, but GitHub turns off schedules in a public repo after 60 days with no activity. The last build from before then works for up to 90 days more. After that the owner has to turn the schedule back on (README, "Builds"). Story 5 asks for this to need no remembering, so it is not fully met. Keeping the schedule alive automatically was not added: whether GitHub allows that was not established.

**Known differences in this build, as the spec expects**: playback is still the web player. Background audio is not turned on (ticket 02 does that), so audio is expected to stop when the phone locks. The download fallback for blocked hosts will not work in the shell, because the staging bucket accepts only the web app's address, and the backend must not change.

**Owner steps left, in this order**

1. Wait until the Apple Developer Program membership is active.
2. Merge the iPhone work to `main`. The signed jobs are skipped, not red, because the variable is not set. Wait for the Amplify deploy to finish, and check that the web app still works. Then check the deploy marker, as below. (GitHub offers "Run workflow" only once the workflow is on `main`. Merging first gives step 5 something to start.)
3. On your own computer, with `gh` signed in as the repo's owner, update `main` and run `scripts/iphone/setup.sh`. It walks through, in order: agreements, the bundle ID, the app record, the API key (Developer role), the certificate, the provisioning profile, and the TestFlight group with yourself in it. Then it creates the `iphone-release` environment with its limits, adds the secrets, and lastly turns signed builds on.
4. Back up `~/.config/tincan-iphone/` somewhere private. Install TestFlight on the iPhone, signed in with the same Apple account.
5. GitHub → Actions → iPhone release → Run workflow → branch `main`. Note when it starts, and when the build can be installed.
6. Accept the TestFlight invitation, install TinCan, open it, sign in, and check that the library shows.
7. Start one from a `ticket/*` branch that contains the workflow, and check that it uploads too. Check that the next push to `main` uploads a build by itself. After the next 1st or 15th, check that the scheduled build ran.
8. After the first later push to `main` that changes only the backend, check that its release waits for the Amplify deploy, then builds. Do the same for the first `[skip-cd]` push that changes only documents: its release should build without a deploy.
9. Record the times and results here, tick what is left, and set the status to `done`.

**The deploy marker, in step 2.** Once the deploy has finished, run this in an up-to-date `main`:

```sh
curl -si https://main.d1s9jkcv1hp6j9.amplifyapp.com/deployed-commit.txt
git rev-parse origin/main
curl -s https://main.d1s9jkcv1hp6j9.amplifyapp.com/ | sha256sum
```

The first should answer `200` with one line: the commit the second prints, then the hash the third prints. (If a `[skip-cd]` push came after the deploy, the commit is the one before it.) If it doesn't, don't turn signed builds on. They would fail after 40 minutes, saying why. The web app is not affected. Check it again after the next deploy, to see that the CDN shows the new line and not the old one.

### 2026-11-28: review fix, waiting for the backend too

**What was wrong**: the wait compared only the page. A backend-only push doesn't change the web build, so the old page matched at once, before Amplify had deployed the new backend. A signed build could then bundle outdated configuration.

**Now** (README, "Builds"; `scripts/iphone/deployed.ts`): after its backend deploy and web build, `amplify.yml` writes `deployed-commit.txt` beside the page, with the commit and the page's SHA-256. A build on `main` needs all three of these:

- The backend's inputs are the same at that commit, at this one and at every commit between. So a docs-only `[skip-cd]` push needs no deploy. A backend change that was later undone still counts, because a deploy in between may have left the backend changed.
- The live page has the hash in the marker.
- Building the web app from this commit, with that configuration, gives exactly that page, as before.

**Why the hash**: the CDN ignores the query string. A request for a live file with a new query got the copy cached a second before. So a fresh answer can't be forced, and a new marker could be read beside an old page. The hash ties the page, and so its configuration, to the deploy that wrote the marker.

**Why git gives the commit**: AWS documents `AWS_COMMIT_ID` as `HEAD` when a deploy is run again.

**Measured here**: the script in a throwaway clone, against a local stand-in for production, with real web builds and `amplify.yml`'s own command. Only the address and the waiting times were changed.

| Case | Result |
| --- | --- |
| The deployed commit | Passes |
| A backend-only push, not deployed | Waits, then fails and leaves no file |
| The same push, once deployed | Passes, with the new configuration |
| A documents-only push, never deployed | Passes |
| A new marker with an old page | Refused |
| No marker, with the web app's page served with a 404, as production does | Refused |
| A checkout without its history | Fails at once |
| A ticket branch's build, without the wait | Works as before |

The tests also cover a change made and undone, a merge that undoes one, production ahead of this commit or on another line of history, a merged docs branch, other inputs such as the lockfile, and malformed markers. They check that the marker command never fails the deploy, even outside a git repository or with nowhere to write, and that the list of inputs covers every file in this repo that the backend bundles. `npm run build` gives the same files with and without the one flag that now marks the iPhone build.

**Only provable after merge**: that Amplify's build has git and `sha256sum` when it writes the marker, that it publishes the file, and that its CDN shows the new one after each deploy. The last matters most after a rollback (README, "Rollbacks"). Also that the workflow's checkout has the whole history. Steps 2, 5, 7 and 8 check these, apart from the CDN after a rollback.

### 2026-11-29: the setup script refused a good certificate

The owner did stages 1 to 9 of `scripts/iphone/setup.sh`. Stage 10 then stopped with "Apple's G3 certificate did not sign yours", before it saved any secrets.

**Cause**: it did sign it. An Apple Distribution certificate has two critical extensions of Apple's own (`1.2.840.113635.100.6.1.4` and `.7`). OpenSSL doesn't know them, so `openssl verify` failed with error 34, "unhandled critical extension". The script hid the reason.

**Fix**: `-ignore_critical`, on that check only. With OpenSSL 3.0.13, it accepts the real certificate. It refuses the same certificate with a changed signature, with a date after it expires, against Apple's G4 certificate, and against a forged certificate with G3's name and key identifier. Making the `.p12` from the real files, the step after the check, works too.

**Also found**: if no browser is open, `xdg-open` can start one and wait for it to close, which holds up the script. Open the browser first. That part is the wizard's library, so it is unchanged.

**The app's name** in App Store Connect is "TinCan Podcasts BR", because "TinCan" was taken. On the home screen it is still "TinCan".

### 2026-11-29: the first signed build, on the owner's iPhone

**The web app**: after the merge (`307794b`), the live site had its `deployed-commit.txt` within 6 minutes. It had the right commit, and the hash of the live page. The owner tried the web app and reported that it seemed to be working. CI is green on that commit.

**Setup**: the fixed script finished. It read back from GitHub the two branch limits and all six secrets, then turned signed builds on. The certificate and the profile expire on 2027-11-29. The owner backed up `~/.config/tincan-iphone/`.

**The first build**: started by hand on `main`, [run 46269476409](https://github.com/BrandonTRamos/Podcasts/actions/runs/46269476409), build 2.1. Times are UTC.

| Time | What |
| --- | --- |
| 13:49:19 | Started by hand |
| 13:50:11 | Web code built and synced on Linux |
| 13:51:05 | Signed |
| 13:52:11 | Uploaded, with no errors |
| 13:56 | Already installed from TestFlight, from the owner's screenshot |

That is under 8 minutes from start to installed. When it could first be installed wasn't recorded, so this is an upper limit. The owner opened it, signed in and saw the library.

**Still to check**: steps 7 and 8, so a build started from a `ticket/*` branch, one started by a push to `main`, a scheduled one, and the two later kinds of push. The time from push to installable still has to be measured with a push.

### 2026-11-29: a push to `main`, and builds started by hand

Times are UTC.

| Run | Started by | Build | Result |
| --- | --- | --- | --- |
| [#2](https://github.com/BrandonTRamos/Podcasts/actions/runs/46269476409) | Hand, `main` | 2.1 | Installed, as above |
| [#3](https://github.com/BrandonTRamos/Podcasts/actions/runs/46270434239) | Merging #77 (`49ff691`) at 14:00:25 | 3.1 | Uploaded at 14:03:42. In TestFlight by 14:12, when the owner looked |
| [#4](https://github.com/BrandonTRamos/Podcasts/actions/runs/46272023821) | Hand, `main` | 4.1 | Succeeded, and seen in TestFlight |
| [#5](https://github.com/BrandonTRamos/Podcasts/actions/runs/46272118720) | Hand, `ticket/02-native-audio-spike`, at 14:18:43 | 5.1 | In TestFlight by 14:25:14. First opened at 14:25:33 |

- **Push to installable**: under 12 minutes (run #3). The owner was away, so it may have been sooner. Run #5 took about 6 and a half minutes from its start.
- **The wait for the deploy**: #77 changed nothing the web app or its backend uses. So run #3 went ahead while the live marker still named `307794b`, as designed. A build that has to wait has not been seen yet.
- **The secrets**: `iphone-release.yml` has no `pull_request` trigger, and the setup script read back from GitHub that only `main` and `ticket/*` can use the environment. Nobody has tried to get round that.
- **Still to check**: a scheduled build (the next is on 1 December), the rest of step 8, and the marker after the next deploy. The status stays `ready-for-human` until then. Ticket 02 only needed the pipeline to work, so this doesn't hold up the later tickets.

### 2026-12-08: the last checks, from the runs, and done

The owner asked for this ticket to be closed out. What was left of steps 7 and 8 was checked from GitHub's and Amplify's records, read-only. None of it needed the phone. Times are UTC.

| Check | Run | Result |
| --- | --- | --- |
| A scheduled build | [run 46829545861](https://github.com/BrandonTRamos/Podcasts/actions/runs/46829545861), `schedule`, on `main` at `0d7ee73`, 2026-12-02 07:03 | Built, signed and uploaded, in 4 minutes |
| A push that changes only documents goes ahead without waiting | [run 46806559040](https://github.com/BrandonTRamos/Podcasts/actions/runs/46806559040), the merge of #98 (`0d7ee73`, planning files only), 2026-12-02 03:59 | Uploaded at 04:03, while Amplify's deploy of the same commit ran until 04:04, so it did not wait |
| A push that changes the backend waits for its deploy | [run 47924406834](https://github.com/BrandonTRamos/Podcasts/actions/runs/47924406834), build 25.1, the merge of #133 (`80a07f1`), 2026-12-07 | Waited 6 minutes for the deploy, then took the configuration and uploaded. Installed on the owner's iPhone and signed in (`tincan-iphone-only` ticket 12) |
| The marker after a deploy | Every deploy since, most recently `d92131b` | The live marker named the new commit each time |

- **Not exactly the pushes step 8 named.** The documents-only push was a merge, not a `[skip-cd]` push. Its backend inputs were unchanged, which is what lets a build go ahead, so the result is the same. The push that waited also changed the client, not only the backend. The wait depends only on the backend's inputs.
- **The schedule's gap stays.** GitHub turns schedules off after 60 days with no activity in a public repository, and this one is public. The README ("Expiry") says how to turn it back on. Story 5 asks for no remembering, so this is met only while the repository is active. Keeping it alive automatically was not added.
- **Since this ticket was written**, the web app was retired (`tincan-iphone-only` ticket 07). Signed builds now fetch the configuration the deploy publishes, instead of reading it out of the live web app. The criteria about the web build and the web app's deploy were true when they were ticked. The rest of this ticket is left as it was, as its history.
