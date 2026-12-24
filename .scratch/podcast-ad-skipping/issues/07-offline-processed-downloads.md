# 07: Offline processed downloads

**What to build:** Keep a downloaded recording and its matching skip data available to the owner offline, including after cloud expiration.

**Blocked by:** 06 Streaming processed episodes

**Status:** done

- [x] Download and verify the complete prepared file against its digest. Commit the audio and manifest together. Never associate a manifest with a partial, replaced or ordinary download.
- [x] Restore the same source and intervals after offline relaunch without requiring a signed URL. Preserve existing downloads and the normal offline stopping rules for Sequential playback.
- [x] Remove associated data on deletion and isolate caches across accounts. Reject stale transfer completions after sign-out. Do not replace a download automatically.
- [x] Automate download-to-offline-playback tests with fixtures, interrupted and resumed transfers, incorrect bytes, cloud expiry, deletion and account switching. Verify the player receives the correct intervals independently of skip execution.

## Verification

Implemented for the integration branch. Delivery to main follows the integration pull request. Ticket 08 owns automatic skipping. The player exposes the same manifest on verified local and streamed sources.

- A temporary Linux Swift harness passed 98 tests from DownloadStoreTests and QueuePlayerTests using real temporary directories, Swift Crypto and fake playback engines. It excludes Apple-only playback, device bridges and book tests. The full AppTests scheme and iOS compile require macOS.
- The cases cover equal-size substitutions, altered metadata, partial and resumed transfers, a bounded authorization retry, recovery with unreadable records, cloud expiry, source changes during prefetch, sequential stopping, ordinary downloads, removal, sign-out and account switching.
- Lint, typecheck and the client build passed. The repository test suite passed 1,714 tests with one skipped. No real account, production service, release or device was used.
