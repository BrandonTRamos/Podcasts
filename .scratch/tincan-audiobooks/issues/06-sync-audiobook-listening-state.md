# 06: Sync audiobook listening state through AWS

**What to build:** Recover the latest synced place after reinstalling TinCan and reconnecting the same library. Keep listening through an AWS outage and reconcile delayed changes without overwriting a newer place.

**Blocked by:** 04: Save and resume books on the iPhone

**Status:** ready-for-agent

**Spec stories:** 25, 28–31, 34.

- [ ] Use TinCan's existing Cognito sign-in and a separate authenticated Amplify, AppSync and DynamoDB record per book. Sync only the opaque book ID, absolute position in recorded seconds, finished flag and device change time as business data. No Audiobookshelf key, new Amplify secret, catalog, audio or private URL is needed in AWS.
- [ ] Apply ADR 1 per book. Conditionally accept changes when the stored change time is absent, earlier or equal. Return the winning state on conflict, including competing first saves. A later deliberate rewind wins over a greater position recorded earlier.
- [ ] Replay durable pending changes oldest first, one at a time per book. Retain unacknowledged work across outages and restarts. Ignore stale responses that would erase a newer pending change. Never replay a previous owner's pending work under another account.
- [ ] Reconcile Library, Continue listening, In Progress, finished state and Replay with the winning place. A fresh installation recovers the latest synced place for the same source and edition. Never promise recovery of changes deleted before sync.
- [ ] Verify first save, simultaneous creates, retries, equal timestamps, newer rewinds, stale writes, multiple books and isolation from episodes through automated service and app tests. Simulate an offline restart and a clean installation separately.
- [ ] Verify authenticated access, denial of anonymous access and real conditional writes in a disposable Amplify sandbox using synthetic records. Record results separately from fixture tests. Keep production data and the owner's live listening state untouched.
