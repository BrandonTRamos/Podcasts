# 09: Final verification and onboarding

**What to build:** Verify that two listeners can safely use the same release and give the administrator a short onboarding procedure. Complete the checks before inviting a trusted listener.

**Blocked by:** 07: Internal TestFlight distribution, 08: Existing data migration

**Status:** done

**Spec stories:** 1, 5, 6, 7, 8, 11, 13, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29

- [x] Run the existing client, backend, build and Swift suites. Record the tested build, environment, migration discrepancies, results and any checks still outstanding. Keep personal identifiers and secrets out of the record.
- [x] Use two authenticated test accounts against a real test backend. Check isolation in both directions for direct and paginated reads, writes, deletes, relationships, live updates, private feed operations and book positions. Confirm that old client requests cannot bypass ownership. Check the unaffected account after each action.
- [ ] On one iPhone, use the first test account to follow, download, queue and play an episode. Allow its position to sync, then sign out. Confirm the second account starts empty with default preferences and no previous download, playback or audiobook access.
- [ ] With the second account, follow the same show, play to another position and unsubscribe. Return to the first account and verify its subscription, synced queue and position remain and signed-out downloads are gone. Use test accounts for this check so the original listener's downloads stay intact.
- [ ] Verify the actual App Store Connect groups and build selections. Check the administrator retains experimental builds and the listener group offers only eligible main builds. Confirm the TinCan-only access settings before sending any invitation.
- [x] Document the rollout order, how to check the original library and report missing items, manual account creation with a permanent password, and the separate App Store Connect and internal TestFlight invitations. Explain the Marketing permissions. Keep new password features deferred.
- [x] Report any unverified device or distribution checks explicitly. Do not declare onboarding ready while required isolation checks are incomplete. Verification does not require inviting the intended listener.

## Comments

### 2026-12-14 · Onboarding blocked

The [rollout and onboarding procedure](../../../docs/iphone/onboarding.md) covers the outstanding checks. Keep listener distribution and invitations off. No production migration or signed release took place. The administrator’s TestFlight group checks are recorded below.

### Initial regression checks at `5903f67`

- Tested integration `5903f67`, the same tree as ticket 08 head `cc5162b`. On Linux with Node 24, `npm ci` left the lockfile unchanged. `npm run check` passed lint, typechecks and 1,112 client, backend and build tests in 84 files. All 60 build tests passed separately. `npm run sync:iphone` passed the client build and Capacitor sync. Release selection used simulated Apple responses.
- The [integration Swift job](https://github.com/BrandonTRamos/Podcasts/actions/runs/49332339045/job/151804632531) and [08 rerun](https://github.com/BrandonTRamos/Podcasts/actions/runs/49330184415/job/151796893007) each logged 410 macOS tests with zero failures, including the corrected download fixture. The [08 unsigned compile](https://github.com/BrandonTRamos/Podcasts/actions/runs/49330184415/job/151797643035) passed. The [integration unsigned compile](https://github.com/BrandonTRamos/Podcasts/actions/runs/49332339045/job/151805425631) for `5903f67` also passed. These initial jobs did not install the app.

### Initial migration and two-listener checks

- Reused only [08’s isolated rehearsal](08-existing-data-migration.md) after matching the AWS account, region, repository, root and nested resources, generated outputs, API endpoint, seven active tables, two confirmed synthetic logins and original listener receipt. In 08, deployment removed the synthetic feed files. The pending request failed as unreachable until the fixtures were restored and that same test request rearmed. The rerun then preserved newer saves. This manual fixture recovery does not establish automatic recovery for failed production requests.
- Signed B in first. B saw seven empty lists. A had the receipt, one category, two shows, four episodes, a queued state, a book place and a settled request. 08 recorded three episodes in total. The original show now had one extra episode with a distinct GUID and an update time after the receipt. The other model counts matched 08.
- A separate read-only sandbox check traced the fourth episode to the first hourly refresh after 08’s fixture restoration. Both original episodes retained their legacy timestamps. The fourth episode’s metadata and derived ID matched the restored feed item. The show’s fetch timestamp followed the episode’s creation by 250 ms. No ingestion invocation occurred near that time. This gives high confidence that normal feed refresh explains the increase from three episodes to four. No migration gap was found.
- Used independent Cognito sessions, direct AppSync queries and mutations, and simultaneous WebSocket subscriptions. For each change, compared the other login’s model data before and after. Compared denials with successful operations in each listener’s own library. Both directions passed.

| Check | Result |
| --- | --- |
| Reads | Followed one-item pages through empty filtered pages to exhaustion, 33 pages per login across seven models. Matched each visible row to the corresponding listener’s direct read. Known foreign IDs, filters for the other listener and the unassigned recording hash yielded no data. Checked both directions of the show and episode relationship, nested pages, feed index and Latest. |
| Shared private fixture | Both could follow the same signed feed independently. A repeat returned only the caller’s own subscription. Each could organize, search, keep an additional item, refresh changed content and retrieve chapters and transcript. Foreign requests returned no private content or changes. For asynchronous refresh, checked unchanged data after 6.5 seconds per foreign request, then observed the subscribed listener’s refresh change the show and episodes. |
| Changes and removal | Foreign category changes, category assignments and mismatched episode and show saves failed. The same episode and recording kept independent positions of 11 and 41 with distinct flags. Foreign unsubscribe left both libraries intact. B’s own unsubscribe removed B’s show, episodes and state while A kept the show, queue and position. A could then unsubscribe independently. |
| Live events | Each login received 24 deliveries across 16 create, update and delete subscriptions plus an old-style category subscription without a listener argument. Every tested subscription delivered a matching event for that listener. No foreign deliveries occurred. Both attempts to subscribe explicitly as the other listener failed. |
| Earlier clients | Unscoped reads stayed private and the former `latest` partition was empty. AppSync rejected 42 direct creates, updates and deletes across all models, plus 24 attempts to change ownership or delete owned rows directly. Tested API requests, without installing an old binary. |

The request outcome arrived before all episodes were stored. The check waited for ingestion to finish before comparing the list. The initial API checks found no isolation failures. Removed 09’s synthetic data and private fixture objects and verified both API views matched their starting snapshots.

### After the review fixes

[PR #197](https://github.com/BrandonTRamos/Podcasts/pull/197) integrated the account switching, reconnect, download and conditional save fixes into [PR #189](https://github.com/BrandonTRamos/Podcasts/pull/189). All four checks passed at `1d0ca2f`.

- [Lint, typechecks and 1,115 tests](https://github.com/BrandonTRamos/Podcasts/actions/runs/49338494560/job/151826845798)
- [411 Swift tests](https://github.com/BrandonTRamos/Podcasts/actions/runs/49338494760/job/151826847869)
- [Client build and Capacitor sync](https://github.com/BrandonTRamos/Podcasts/actions/runs/49338494760/job/151826849087)
- [Unsigned iPhone compile](https://github.com/BrandonTRamos/Podcasts/actions/runs/49338494760/job/151827448420)

The isolated backend ran `941dff4`, which has the same Git tree as `1d0ca2f`. Both listeners passed independent saves, rewinds, stale write handling, category changes, feed operations, pagination and unsubscribe. All 126 checks of the other account passed. AppSync rejected 66 unauthorized mutations. Each listener received 26 live events and zero events from the other account. Removing all synthetic additions restored both API views and all seven tables exactly to their starting state.

Ticket 08’s original repeat migration passed independently, preserving newer saves. For the final check, the original inventory was missing. When it was removed is unknown. Two read-only migration reports using a reconstructed inventory matched and showed no pending work. They could not verify the original inventory fingerprint.

Teardown verification confirmed removal of all 13 sandbox stacks and found no remaining resources from the rehearsal.

### 2026-12-14 · Two listeners on one iPhone simulator

The [GitHub Actions handover run](https://github.com/BrandonTRamos/Podcasts/actions/runs/49355441364/job/151900032339) passed **27/27 checkpoints across two launches**. [Draft #198](https://github.com/BrandonTRamos/Podcasts/pull/198) at `dbf25ac` added only temporary test files to `1d0ca2f`. All six checks passed. The draft closed without merging.

The job installed TinCan 1.0 (build 1) with local ad hoc signing on an iPhone 17 simulator running iOS 27.0. It used the real Capacitor plugins, Keychain, native player, file download and shelf cache. Authentication was synthetic. An in-memory backend and local HTTPS fixtures supplied the test data.

1. After relaunch, A’s session, dark mode preference and shelf returned. A followed a show, downloaded and queued an episode, played the download and saved a position of 7.12 seconds. Signing out cleared the files and shelf.
2. B’s library stayed empty even after a late update. B had default settings and no shelf. B followed the same show, streamed the same episode, saved 21.09 seconds, unsubscribed and signed out.
3. A signed back in. The queue returned without the download. The saved position and playback resume point both measured 7.12 seconds.

The simulator did not connect to the real backend. Authenticated sync on a physical iPhone, background download delivery and lock-screen behavior remain unverified.

### Human checks and rollout still open

- **iPhone.** Run both handover checks on a clean physical test iPhone with a fresh isolated sandbox and an approved signed build targeting that sandbox. Standard signed ticket builds connect to production.
- **TestFlight.** The administrator confirmed automatic distribution of Xcode builds for the existing administrator group and recreated **TinCan Listeners** with automatic distribution unchecked. A screenshot showed zero testers and zero builds in the replacement group. The `IPHONE_LISTENER_GROUP_ID` secret and `IPHONE_LISTENER_FIRST_RUN` variable are unset. Verify the replacement group ID, key permissions, actual build assignments in both groups and TinCan-only Marketing access before onboarding.
- **Production.** Inventory the original library before merging to `main`. After deployment, verify continuity, apply and recheck the migration, then verify the original listener’s in-place upgrade. Actual release selection requires a safe post-merge `main` build. No invitations have been sent.

### 2026-12-21 · Closed without the remaining checks

Closed at the owner's request on 2026-12-21, without the checks that are still unticked. That says nothing about whether they would pass: no record of them on a phone exists. A fault found in normal use becomes a new ticket. In particular, this isn't a finding that onboarding is ready: one listener handing a physical iPhone to another was checked only on a simulator, with synthetic sign-in and no real backend.
