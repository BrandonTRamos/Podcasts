# 06: Streaming processed episodes

**What to build:** Let the pilot Listener stream a prepared episode immediately when available and use ordinary playback otherwise. Exercise this with published test recordings before automatic preparation exists.

**Blocked by:** 01 Account eligibility and settings, 03 Private audio storage

**Status:** done

- [x] Enforce eligibility on the server for metadata and grants. Prefer existing downloads, then a matching prepared recording, then the original enclosure. Never block Play waiting for processing.
- [x] Pin the source and manifest for the session. Refresh signed range requests only for that recording. Do not switch an active stream when analysis finishes or attach prepared timestamps to the original enclosure.
- [x] On midstream failure retry the pinned source, then offer ordinary playback without silently seeking into a different version. Preserve resume state until actual playback and never mark a failed load played.
- [x] Automate tests through the player for delayed availability, equal-length different recordings, expiring URLs, missing objects, network interruption and an ineligible account following the same show.

## Comments

- Implemented for the integration branch. The feature reaches main only through the integration pull request.
- The AppSync resolver requires both the existing live gate and a deployment-scoped reader. No real identity, AWS deployment, gate change or phone session was used. Ticket 07 owns offline delivery, 08 owns skipping and 12 owns device verification.
- Verified the client and backend suite, lint, typecheck, build and disposable S3/DynamoDB publication, authorization and range reads. Seven new QueuePlayer cases passed 30 runs in a temporary Linux Swift harness with fake engines and Apple-only dependencies omitted. The complete AppTests scheme, actual AVFoundation playback and the streaming startup regression require the macOS job.
- Fixed a startup race by reading cached prefix, EOF, fallback and error together. The regression delivers the complete MP3 between snapshot and evaluation and separately exercises empty EOF. Existing cache counts, filename changes, local swap and unload assertions remain.
- Follow-up for locked playback in [PR #280](https://github.com/BrandonTRamos/Podcasts/pull/280). Native audio renews Cognito access for the same login without persisting a media grant. Eighteen focused player tests passed 30 runs in the Linux harness, including concurrent renewal, account changes and denial. The macOS engine test now waits for the player’s ready and playing callbacks as well as worker frames before asserting duration. macOS and physical device checks remain separate.
