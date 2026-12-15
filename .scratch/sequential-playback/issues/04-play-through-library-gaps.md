# 04: Play through gaps in the saved library

**What to build:** Start from an older episode found through feed search and hear the actual next release, even if hundreds of intervening episodes are missing from the library.

**Blocked by:** 01

**Status:** ready-for-agent

**Spec stories:** 25–28, 41

[Feature spec](../spec.md) · [Testing decisions](../spec.md#testing-decisions) · [All approved iPhone mockups](../spec.md#approved-iphone-mockups)

**Prerequisites:** [01 · Play saved episodes in order](01-play-saved-episodes-in-order.md)

## Acceptance criteria

- [ ] Keep the existing Add step for an unsaved search result. Once added, the episode offers the same **Play from here** action. Show the actual next title in Now Playing even when it has not yet been saved.
- [ ] At sequence start, obtain the full available order from the authenticated subscription’s feed and the listener’s saved episodes. Follow all pages beyond the search and initial subscription limits. Deduplicate by stable episode identity, retain saved-only entries and order by publication time. Make ties and missing dates deterministic across refreshes.
- [ ] Resolve private feeds under the signed-in listener’s ownership. Check access before fetching or keeping an episode. Keep sensitive addresses out of errors and logs. Reject stale results after an account change or unsubscribe.
- [ ] Collecting the order must not bulk-save episodes, fill Recently Added or download audio. Keep each missing episode only as it is reached. Support advancement while locked, retaining enough information to reconcile the reached episode and its history after JavaScript resumes.
- [ ] Make duplicate deliveries and save retries safe. Preserve pending history until the episode is available for the save. If the order is incomplete, do not jump to a later saved episode or report the show as finished. Ticket 05 supplies failure recovery.
- [ ] Test a feed with 20–500 and a library containing only 20 and 401–500. Verify 20 → 21 → 22 while locked, one entry per reached episode, no bulk inserts, and no duplicate at 401. Include overlapping pages, undated entries, ties, failed saves and a second listener. Check the existing menu and upcoming title with real episode metadata in both themes.

## Approved iPhone mockups

Follow the approved layout and copy for the new controls. Keep existing TinCan behavior elsewhere. Use the spec for playback rules. Select a screen name to open the interactive mockup or a capture to see it at full size.

| Interactive screen | Dark | Light |
| --- | --- | --- |
| [01 · Start here](../mockups.html#start) | <a href="../screens/start-dark.png"><img src="../screens/start-dark.png" width="156" alt="01 · Start here in dark mode"></a> | <a href="../screens/start-light.png"><img src="../screens/start-light.png" width="156" alt="01 · Start here in light mode"></a> |
| [02 · Now Playing](../mockups.html#playing) | <a href="../screens/playing-dark.png"><img src="../screens/playing-dark.png" width="156" alt="02 · Now Playing in dark mode"></a> | <a href="../screens/playing-light.png"><img src="../screens/playing-light.png" width="156" alt="02 · Now Playing in light mode"></a> |
