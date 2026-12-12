# 06: Sync audiobook listening state through AWS

**What to build:** Recover the latest synced place after reinstalling TinCan and reconnecting the same library. Keep listening through an AWS outage and reconcile delayed changes without overwriting a newer place.

**Blocked by:** 04: Save and resume books on the iPhone

**Status:** done

**Spec stories:** 25, 28–31, 34.

- [x] Use TinCan's existing Cognito sign-in and a separate authenticated Amplify, AppSync and DynamoDB record per book. Sync only the opaque book ID, absolute position in recorded seconds, finished flag and device change time as business data. No Audiobookshelf key, new Amplify secret, catalog, audio or private URL is needed in AWS.
- [x] Apply ADR 1 per book. Conditionally accept changes when the stored change time is absent, earlier or equal. Return the winning state on conflict, including competing first saves. A later deliberate rewind wins over a greater position recorded earlier.
- [x] Replay durable pending changes oldest first, one at a time per book. Retain unacknowledged work across outages and restarts. Ignore stale responses that would erase a newer pending change. Never replay a previous owner's pending work under another account.
- [x] Reconcile Library, Continue listening, In Progress, finished state and Replay with the winning place. A fresh installation recovers the latest synced place for the same source and edition. Never promise recovery of changes deleted before sync.
- [x] Verify first save, simultaneous creates, retries, equal timestamps, newer rewinds, stale writes, multiple books and isolation from episodes through automated service and app tests. Simulate an offline restart and a clean installation separately.
- [x] Verify authenticated access, denial of anonymous access and real conditional writes in a disposable Amplify sandbox using synthetic records. Record results separately from fixture tests. Keep production data and the owner's live listening state untouched.

## Comments

### Implementation, 2026-12-12

- The authenticated `BookState` model uses the opaque book ID as its primary key. It stores absolute seconds, completion and the device's UTC change time. AppSync manages the usual model timestamps. The app compares only device times, retries the conditional update after a competing create and retains the pending change if it cannot read the winner.
- Swift keeps pending changes and a synced place per book in the protected listening journal. The same atomic rewrite acknowledges one change and caches the winner, unless another local change still awaits an answer. The bridge only returns the current owner's book entries. The app checks the session again before conflict retries.
- A connected shelf fetches all pages on launch, connection, refresh, network recovery and foreground return. Paused playback adopts the winner. Active playback and outstanding seeks continue. Reinstalling recovers only synced changes for matching book IDs. Deleting the app loses unsent changes.

### Automated checks with synthetic fixtures

- Node 24.24.0 passed `npm run check` (lint, client and backend type checks, 1,021 tests in 71 files) and `npm run sync:iphone` (client build and Capacitor sync). No tracked changes from sync. `git diff --check` passed.
- Service tests exercise simultaneous first saves, retries, equal times, an older losing change, an unreadable winner, pagination, field selection and sign-out during a conflict. Full-app tests exercise an AWS outage, offline restart over surviving state, ordered replay, owner filtering, an equal-time delayed refresh, a paused conflict, Replay and episode isolation. The clean installation uses fresh device and native storage over a seeded data API, then reopens offline.
- Swift 6.1.2 parsed both targets on Linux. A temporary SwiftPM harness passed 55 tests across journal, queue player and engine routing, including a same-time pending rewind, a competing cached finish and clock skew after restart. The harness adapted test discovery, used stand-ins for Apple asset and chapter APIs, and omitted three Apple-dependent chapter tests. The existing backup-exclusion test failed on Linux because Foundation returned nil for the resource flag. It was excluded from the passing run.
- The full macOS Swift suite and Xcode build require CI. Physical iPhone verification belongs to ticket 07. No release was made.

### Live disposable Amplify sandbox

- Verified the configured AWS account and region against TinCan, confirmed the new identifier was unused, and checked that the sandbox stack owned the generated Cognito pool, client and AppSync API. Used a synthetic account with delivery suppressed and synthetic records only. No owner data, existing sandbox or production changes.
- Anonymous list and create requests both returned HTTP 401. TinCan's Cognito sign-in, authenticated list, initial create and retry succeeded. Real conditional writes accepted a missing timestamp, a later rewind from 89.25 to 3.75 seconds and an equal-time finish. A stale save returned the newer rewind. Simultaneous first saves converged on the later change. A second book and an episode with the same ID stayed independent.
- Deleted the unique sandbox. The root and 11 nested stacks reached `DELETE_COMPLETE`. Inventory checks found none of its six tables, API, Cognito pools, 15 functions, two buckets, state machine, 35 roles or four parameters. Removed four Lambda log groups belonging to those functions and verified none remained.
