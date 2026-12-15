# 07: Sync private positions across devices

**What to build:** Resume each podcast on another iPhone signed into the same TinCan account. Keep replacements, clears and caught-up status consistent while isolating listeners who share a device or a subscription.

**Blocked by:** 03, 06

**Status:** done

**Spec stories:** 37–41

[Feature spec](../spec.md) · [Testing decisions](../spec.md#testing-decisions) · [All approved iPhone mockups](../spec.md#approved-iphone-mockups)

**Prerequisites:** [03 · Replace or clear a saved sequence](03-replace-or-clear-sequential-playback.md) · [06 · Stop when caught up and offer new releases](06-catch-up-and-offer-new-releases.md)

## Acceptance criteria

- [x] Sync one sequential playback position per authenticated listener and podcast. Distinguish an in-progress place, a caught-up boundary and an explicit clear. Preserve the episode, confirmed timestamp and device change time needed to reconcile each change independently of regular episode history.
- [x] On a fresh installation or another device, recover the saved place, replacement, clear or first new release on the correct show page. Do not auto-start audio, reset the manual queue or treat regular Play as a sequence update.
- [x] Replay pending native changes in order after reconnect or restart. Acknowledge durable changes only after the backend answers. Use the most recent device change time per listener and podcast, including intentional rewinds. Older offline writes, retries and stale reads cannot revive cleared or replaced positions.
- [x] Enforce ownership for all reads, writes, lists and live updates, including the referenced podcast and episode. Scope local caches and pending changes to the active account. Reject late results across account switches and honor existing sign-out and unsubscribe behavior. Preserve existing library, queue, audiobook and download data on upgrade.
- [x] Test two devices for one listener and two accounts following the same feed. Cover offline restart, competing edits, a delayed old save after clear, a newer rewind, repeated delivery, a new release after catch-up and account switching on one phone. Verify real authorization and persistence using isolated test data wherever fakes cannot prove them.
- [x] Compare the restored card, confirmed removal and first new release with the approved references in both themes. Confirm that no title, time or control from the previous listener survives account switching.

## Approved iPhone mockups

Follow the approved layout and copy for the new controls. Keep existing TinCan behavior elsewhere. Use the spec for playback rules. Select a screen name to open the interactive mockup or a capture to see it at full size.

| Interactive screen | Dark | Light |
| --- | --- | --- |
| [03 · Resume a show](../mockups.html#resume) | <a href="../screens/resume-dark.png"><img src="../screens/resume-dark.png" width="156" alt="03 · Resume a show in dark mode"></a> | <a href="../screens/resume-light.png"><img src="../screens/resume-light.png" width="156" alt="03 · Resume a show in light mode"></a> |
| [06 · Confirm clearing](../mockups.html#confirm-clear) | <a href="../screens/confirm-clear-dark.png"><img src="../screens/confirm-clear-dark.png" width="156" alt="06 · Confirm clearing in dark mode"></a> | <a href="../screens/confirm-clear-light.png"><img src="../screens/confirm-clear-light.png" width="156" alt="06 · Confirm clearing in light mode"></a> |
| [08 · New release](../mockups.html#new-release) | <a href="../screens/new-release-dark.png"><img src="../screens/new-release-dark.png" width="156" alt="08 · New release in dark mode"></a> | <a href="../screens/new-release-light.png"><img src="../screens/new-release-light.png" width="156" alt="08 · New release in light mode"></a> |

## Comments

### 2026-12-14 · Private sequence sync

The authenticated mutation checks both the listener’s subscription and the episode before conditionally changing four optional fields on that podcast. No table migration is required. Device time orders the writes independently of episode history. Equal timestamps keep the first accepted change. A clear retains its timestamp and episode so a delayed save cannot restore the card.

The native journal coalesces consecutive ticks and replays distinct decisions one at a time per show, after any required archive save. Each response acknowledges only its own ID. A newer remote decision detaches the superseded sequence, leaving playing audio to finish and canceling a waiting load. A fresh phone rebuilds the complete order when it opens the show. Restoring the card leaves the existing queue intact and starts no audio.

### Isolated AWS verification

- Verified the configured AWS account, region, unused sandbox identifier, stack ancestry and generated Cognito and AppSync outputs. Created two synthetic users with invitations suppressed and a private, temporary 253-item feed. No production or previous sandbox resources were changed.
- Both listeners followed the same feed and received the newest 100 episodes. The first request remained pending while the new event source reported no processed records. Invoking this sandbox’s ingest function with that request’s synthetic insert completed it. This did not verify automatic first-request delivery.
- Used independent Cognito sessions, direct AppSync operations and simultaneous WebSocket subscriptions. Each account could read only its own show, including through one-item list pages. Each read its archive in pages of 250 and 3. Foreign reads, continuation tokens and keeps returned no private content. Repeated owned keeps succeeded.
- Same-account sessions recovered the saved position and the winning rewind. Both accounts passed competing changes, replacement, caught-up boundary, clear, delayed save and repeated delivery. Foreign and mixed references, missing episodes and direct model updates were rejected. The other account’s show was unchanged. The subscriptions received six and five owned updates respectively and zero foreign updates. Unsubscribing each account removed its own show and subsequent saves failed.
- Deleted the private feed and bucket, all 13 sandbox stacks and 10 remaining function log groups. Verified stack deletion and absence of the seven tables, functions, API, auth pools, roles, parameters, buckets and function log groups.

### Local verification

- Full-app tests use separate fake phones and a shared login, then switch accounts on one phone. They cover a fresh installation, locked and offline changes, restart, retry after a lost answer, a missed replacement, a later rewind, remote clear, resubscription, a full cache and the first release after catch-up. A delayed result from the previous account leaves no prior title, time, mini player or sequence control.
- Compared the restored card, clear confirmation and removal, and first new release with the approved dark and light references. Headless Chromium rendered the app test markup with the app stylesheet at 390 × 844 and 320 × 700 with 16 and 20 px root type respectively. No horizontal overflow in the card, time or dialog controls. Fixture titles and artwork differ from the mockups. The inactive clear explains that history and queue stay intact.
- A temporary Swift 6.2 Linux harness passed 25 journal tests, including restart, ordered replay, duplicate timestamps and foreign clocks. The harness adapted synchronous XCTest methods for Linux and skipped the Apple backup attribute check. The six changed Swift files passed syntax parsing.
- After integrating ticket 05 at `97cbacf`, the remote-clear regression test caught the fake player leaving a waiting load active. Both local and remote clears now use the same behavior in the fake, matching Swift. Node 24.24.0 passed `npm run check` (lint, client and backend type checks, 1,196 tests in 87 files) and `npm run build`. The lockfile is unchanged.
- Xcode, the full macOS Swift suite and unsigned compile remain for CI. The AWS checks exercised the API separately from the app tests. Physical iPhone, real audio, Dynamic Type and TestFlight checks remain with ticket 08.

### 2026-12-14 · Locked archive replay

The locked archive test from ticket 04 expected only the final checkpoint after restart. That assertion reproduced the macOS failure in the Linux harness. Ticket 07 keeps pending checkpoints for 20, 21 and 22 in order, with 22 active at 0:00. The test now verifies that only 20 finished, only 21 and 22 need keeping, and answering the first checkpoint and keeping 21 leave the remaining changes pending for the original listener.

- The updated test failed when a temporary harness retained only the last checkpoint. With the repository implementation, all 120 Linux Swift tests passed, including 22 sequential player and 25 journal tests. The harness uses stand-ins for Apple APIs and excludes the backup attribute and audiobook tests.
- All six Swift files changed by this ticket passed syntax parsing. The sequence and account switching app suites passed all 65 tests on Node 24.24.0.
- The same macOS job also timed out in the AAC-in-M4A audiobook fixture. That test requires Apple audio support and remains for CI. No playback code changed in this fix.
