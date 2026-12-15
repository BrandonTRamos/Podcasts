# 01: Play saved episodes in order

**What to build:** Choose **Play from here** on a library episode and hear the rest of that podcast in publication order, including with the screen locked. Leave the manual queue intact.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

**Spec stories:** 1–13, 41

[Feature spec](../spec.md) · [Testing decisions](../spec.md#testing-decisions) · [All approved iPhone mockups](../spec.md#approved-iphone-mockups)

## Acceptance criteria

- [ ] Add **Play from here** as the first, filled action in the existing menu for playable library episodes. Keep ordinary Play, unsaved search results, previews and audiobooks working as before.
- [ ] For a show with its episodes already saved, start the chosen episode at 0:00. Continue from the beginning of each later episode, including played and partially heard episodes. Ignore the current search, sort and Unplayed filter. Do not change the visible list order.
- [ ] In Now Playing, show **Playing in order**, the next title and a separate Next button below the transport. Preserve the existing speed, effects, chapters, timed skips and Queue access. Show real titles, including long ones, in both themes with larger text and accessible controls.
- [ ] Let native playback advance through successive episodes without JavaScript running. Support both playback engines, streams and local copies. Next from the app, lock screen or headphones moves forward by exactly one episode. Stop when there is no successor. Ticket 06 handles the persistent caught-up state.
- [ ] Write normal progress and mark natural completions played. Skipping never marks an unfinished episode played or clears a previous played flag. Reject duplicate or late callbacks after a switch.
- [ ] Keep sequence playback independent of the manual queue. Do not add, remove or reorder entries, including an episode present in both. Queue edits and sync updates cannot redirect the active sequence. Returning to regular Play uses the current queue.
- [ ] Drive the complete app and native player with 42 partially heard, 43 already played and queued, and 44 unplayed. Verify 42 → 43 → 44 from zero with and without remote skips, suspended JavaScript and a nonempty queue. Assert history, active episode, starting times and queue order after returning to the app.

## Approved iPhone mockups

Follow the approved layout and copy for the new controls. Keep existing TinCan behavior elsewhere. Use the spec for playback rules. Select a screen name to open the interactive mockup or a capture to see it at full size.

| Interactive screen | Dark | Light |
| --- | --- | --- |
| [01 · Start here](../mockups.html#start) | <a href="../screens/start-dark.png"><img src="../screens/start-dark.png" width="156" alt="01 · Start here in dark mode"></a> | <a href="../screens/start-light.png"><img src="../screens/start-light.png" width="156" alt="01 · Start here in light mode"></a> |
| [02 · Now Playing](../mockups.html#playing) | <a href="../screens/playing-dark.png"><img src="../screens/playing-dark.png" width="156" alt="02 · Now Playing in dark mode"></a> | <a href="../screens/playing-light.png"><img src="../screens/playing-light.png" width="156" alt="02 · Now Playing in light mode"></a> |
