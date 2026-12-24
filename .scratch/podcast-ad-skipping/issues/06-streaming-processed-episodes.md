# 06: Streaming processed episodes

**What to build:** Let the pilot Listener stream a prepared episode immediately when available and use ordinary playback otherwise. Exercise this with published test recordings before automatic preparation exists.

**Blocked by:** 01 Account eligibility and settings, 03 Private audio storage

**Status:** ready-for-agent

- [ ] Enforce eligibility on the server for metadata and grants. Prefer existing downloads, then a matching prepared recording, then the original enclosure. Never block Play waiting for processing.
- [ ] Pin the source and manifest for the session. Refresh signed range requests only for that recording. Do not switch an active stream when analysis finishes or attach prepared timestamps to the original enclosure.
- [ ] On midstream failure retry the pinned source, then offer ordinary playback without silently seeking into a different version. Preserve resume state until actual playback and never mark a failed load played.
- [ ] Automate tests through the player for delayed availability, equal-length different recordings, expiring URLs, missing objects, network interruption and an ineligible account following the same show.
