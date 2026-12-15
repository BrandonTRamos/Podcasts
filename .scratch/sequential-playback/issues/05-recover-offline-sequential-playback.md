# 05: Continue offline and recover from failures

**What to build:** Play consecutive downloads in order offline. Stop at a missing or failed episode and let the listener retry or skip it explicitly, preserving their place across a restart.

**Blocked by:** 02, 04

**Status:** ready-for-agent

**Spec stories:** 29–33, 38, 41

[Feature spec](../spec.md) · [Testing decisions](../spec.md#testing-decisions) · [All approved iPhone mockups](../spec.md#approved-iphone-mockups)

**Prerequisites:** [02 · Save and resume each show on iPhone](02-resume-each-podcast.md) · [04 · Play through gaps in the saved library](04-play-through-library-gaps.md)

## Acceptance criteria

- [ ] Use the last known episode order for the current listener and show. Play available local copies consecutively with no network, including while locked. Do not create new downloads or filter the order down to downloaded items.
- [ ] When the next episode is unavailable, stop there even if a later episode is downloaded. Preserve its identity and 0:00 for a new start, or the last confirmed timestamp if playback failed partway through. Keep the blocked position on relaunch and on **Continue listening**.
- [ ] Show the episode, a reason appropriate to the failure, confirmation that the place is saved, **Retry** and **Skip episode**. Keep messages and controls accessible in both themes with larger text. If the order is unknown, allow a retry without inventing a successor or claiming the listener is caught up.
- [ ] Retry the same episode at the saved time. **Skip episode** advances once to the immediate known successor at zero without marking the failed episode played. Stop again on another failure. Do not consume the manual queue, silently skip ahead or mark a failed load finished.
- [ ] Retain offline progress through connectivity changes and restart for the existing durable save flow. Ignore a late result from an abandoned retry after a skip, switch or new selection.
- [ ] Test the full app and native player with 41, 42 and 44 downloaded and 43 unavailable. Verify 41 → 42 → stop at 43, restart offline and test both reconnect plus Retry and explicit Skip to 44. Include a midstream failure, two consecutive failures and an unavailable order.

## Approved iPhone mockups

Follow the approved layout and copy for the new controls. Keep existing TinCan behavior elsewhere. Use the spec for playback rules. Select a screen name to open the interactive mockup or a capture to see it at full size.

| Interactive screen | Dark | Light |
| --- | --- | --- |
| [04 · Offline](../mockups.html#offline) | <a href="../screens/offline-dark.png"><img src="../screens/offline-dark.png" width="156" alt="04 · Offline in dark mode"></a> | <a href="../screens/offline-light.png"><img src="../screens/offline-light.png" width="156" alt="04 · Offline in light mode"></a> |
| [03 · Resume a show](../mockups.html#resume) | <a href="../screens/resume-dark.png"><img src="../screens/resume-dark.png" width="156" alt="03 · Resume a show in dark mode"></a> | <a href="../screens/resume-light.png"><img src="../screens/resume-light.png" width="156" alt="03 · Resume a show in light mode"></a> |
