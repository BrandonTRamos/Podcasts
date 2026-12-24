# 07: Offline processed downloads

**What to build:** Keep a downloaded recording and its matching skip data available to the owner offline, including after cloud expiration.

**Blocked by:** 06 Streaming processed episodes

**Status:** ready-for-agent

- [ ] Download and verify the complete prepared file against its digest. Commit the audio and manifest together. Never associate a manifest with a partial, replaced or ordinary download.
- [ ] Restore the same source and intervals after offline relaunch without requiring a signed URL. Preserve existing downloads and the normal offline stopping rules for Sequential playback.
- [ ] Remove associated data on deletion and isolate caches across accounts. Reject stale transfer completions after sign-out. Do not replace a download automatically.
- [ ] Automate download-to-offline-playback tests with fixtures, interrupted and resumed transfers, incorrect bytes, cloud expiry, deletion and account switching. Verify the player receives the correct intervals independently of skip execution.
