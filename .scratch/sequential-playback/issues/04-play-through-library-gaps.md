# 04: Play through gaps in the saved library

**What to build:** Start from an older episode found through feed search and hear the actual next release, even if hundreds of intervening episodes are missing from the library.

**Blocked by:** 01

**Status:** done

**Spec stories:** 25–28, 41

[Feature spec](../spec.md) · [Testing decisions](../spec.md#testing-decisions) · [All approved iPhone mockups](../spec.md#approved-iphone-mockups)

**Prerequisites:** [01 · Play saved episodes in order](01-play-saved-episodes-in-order.md)

## Acceptance criteria

- [x] Keep the existing Add step for an unsaved search result. Once added, the episode offers the same **Play from here** action. Show the actual next title in Now Playing even when it has not yet been saved.
- [x] At sequence start, obtain the full available order from the authenticated subscription’s feed and the listener’s saved episodes. Follow all pages beyond the search and initial subscription limits. Deduplicate by stable episode identity, retain saved-only entries and order by publication time. Make ties and missing dates deterministic across refreshes.
- [x] Resolve private feeds under the signed-in listener’s ownership. Check access before fetching or keeping an episode. Keep sensitive addresses out of errors and logs. Reject stale results after an account change or unsubscribe.
- [x] Collecting the order must not bulk-save episodes, fill Recently Added or download audio. Keep each missing episode only as it is reached. Support advancement while locked, retaining enough information to reconcile the reached episode and its history after JavaScript resumes.
- [x] Make duplicate deliveries and save retries safe. Preserve pending history until the episode is available for the save. If the order is incomplete, do not jump to a later saved episode or report the show as finished. Ticket 05 supplies failure recovery.
- [x] Test a feed with 20–500 and a library containing only 20 and 401–500. Verify 20 → 21 → 22 while locked, one entry per reached episode, no bulk inserts, and no duplicate at 401. Include overlapping pages, undated entries, ties, failed saves and a second listener. Check the existing menu and upcoming title with real episode metadata in both themes.

## Approved iPhone mockups

Follow the approved layout and copy for the new controls. Keep existing TinCan behavior elsewhere. Use the spec for playback rules. Select a screen name to open the interactive mockup or a capture to see it at full size.

| Interactive screen | Dark | Light |
| --- | --- | --- |
| [01 · Start here](../mockups.html#start) | <a href="../screens/start-dark.png"><img src="../screens/start-dark.png" width="156" alt="01 · Start here in dark mode"></a> | <a href="../screens/start-light.png"><img src="../screens/start-light.png" width="156" alt="01 · Start here in light mode"></a> |
| [02 · Now Playing](../mockups.html#playing) | <a href="../screens/playing-dark.png"><img src="../screens/playing-dark.png" width="156" alt="02 · Now Playing in dark mode"></a> | <a href="../screens/playing-light.png"><img src="../screens/playing-light.png" width="156" alt="02 · Now Playing in light mode"></a> |

## Comments

### 2026-12-14 · Implementation and local evidence

The authenticated archive query follows publisher continuations and returns lightweight metadata in pages of 250. Each page re-reads the feed and checks a digest of the subscription and metadata. A changed or incomplete result fails the lookup and leaves the previous complete order intact. The app merges that order with all saved pages and caches it per listener and subscription. Undated entries come first, with stable episode IDs breaking ties.

Native advancement journals feed-only episode IDs before playback, including skips at zero. The app keeps those episodes through the authenticated mutation and releases their pending history only after confirmation. The automatic path leaves Recently Added and downloads alone.

- The complete app first showed 401 after adding 20. Both themes now show the feed title for 21. App tests cover 20 → 21 → 22 with JavaScript suspended, 400 → 401 → 402 with a corrected title and a saved-only release, overlaps, undated entries, ties, an incomplete refresh, offline reuse, duplicate reaches and a failed keep across restart.
- Handler and client tests cover overlapping publisher pages, partial and changed snapshots, a second listener, stale credentials, unsubscribe races, resubscription and concurrent keeps. The backend tests use a fake store and HTTP responses.
- Node 24.24.0 passed `npm run check` with 1,143 tests across 87 files and `npm run build`. The lockfile is unchanged.
- A temporary Linux Swift 6.2 harness passed 16 queue and sequential player tests using the repository player, journal, fake engines and stand-ins for unavailable Apple APIs. The new test first reopened the journal with no reaches and now recovers exactly 21 and 22 for the original listener. All changed Swift files passed syntax parsing.
- Xcode and the full macOS suite remain for CI. Live AppSync authorization, actual iOS suspension and audio, and physical layout at large text sizes were not verified locally. The app tests use the approved menu and Now Playing copy with fixture metadata. Ticket 08 covers TestFlight.
