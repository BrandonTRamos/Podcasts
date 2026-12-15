# 06: Stop when caught up and offer new releases

**What to build:** Stop at the latest release, remember where the listener finished and offer the first subsequent release when the podcast updates.

**Blocked by:** 02, 04

**Status:** ready-for-agent

**Spec stories:** 34–36, 41

[Feature spec](../spec.md) · [Testing decisions](../spec.md#testing-decisions) · [All approved iPhone mockups](../spec.md#approved-iphone-mockups)

**Prerequisites:** [02 · Save and resume each show on iPhone](02-resume-each-podcast.md) · [04 · Play through gaps in the saved library](04-play-through-library-gaps.md)

## Acceptance criteria

- [ ] On natural completion of the final available episode, save its identity as the caught-up boundary and stop. Preserve the manual queue and the normal completed listening state. Never infer completion from a failed lookup, missing download or partial page.
- [ ] Show **Caught up** in the finished player with no next title or enabled episode Next action. Hide **Continue listening** on the show page while caught up. Retain this state across relaunch and normal play of other audio.
- [ ] On refresh, compare the available order with the remembered boundary. If 51–53 appeared after 50, offer 51 at 0:00 with **New episode**, regardless of its normal listening history. Refresh alone must not start audio or change the current player.
- [ ] One tap starts 51 from zero and continues to 52 and 53. Do not advance the saved boundary merely because a newer release arrived. Repeated refreshes without new releases do not cause replays or duplicate cards.
- [ ] Exercise a locked final transition, a nonempty manual queue, restart, repeated and partial refreshes, and multiple new releases through app, native and feed tests. Check both approved layouts in both themes with long titles, accessible labels and large text.

## Approved iPhone mockups

Follow the approved layout and copy for the new controls. Keep existing TinCan behavior elsewhere. Use the spec for playback rules. Select a screen name to open the interactive mockup or a capture to see it at full size.

| Interactive screen | Dark | Light |
| --- | --- | --- |
| [07 · Caught up](../mockups.html#caught-up) | <a href="../screens/caught-up-dark.png"><img src="../screens/caught-up-dark.png" width="156" alt="07 · Caught up in dark mode"></a> | <a href="../screens/caught-up-light.png"><img src="../screens/caught-up-light.png" width="156" alt="07 · Caught up in light mode"></a> |
| [08 · New release](../mockups.html#new-release) | <a href="../screens/new-release-dark.png"><img src="../screens/new-release-dark.png" width="156" alt="08 · New release in dark mode"></a> | <a href="../screens/new-release-light.png"><img src="../screens/new-release-light.png" width="156" alt="08 · New release in light mode"></a> |
