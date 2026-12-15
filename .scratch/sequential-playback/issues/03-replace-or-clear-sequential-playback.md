# 03: Replace or clear a saved sequence

**What to build:** Let a listener change the starting point or remove one show’s saved sequence deliberately, without losing listening history or interrupting unrelated audio.

**Blocked by:** 02

**Status:** ready-for-agent

**Spec stories:** 21–24, 41

[Feature spec](../spec.md) · [Testing decisions](../spec.md#testing-decisions) · [All approved iPhone mockups](../spec.md#approved-iphone-mockups)

**Prerequisites:** [02 · Save and resume each show on iPhone](02-resume-each-podcast.md)

## Acceptance criteria

- [ ] When **Play from here** targets a different episode on a show with a saved place, show the proposed start, the current episode and saved time, and the 0:00 starting time. Cancel or dismiss without changing audio, mode or saved state. Confirm to replace only this show’s place and start the chosen episode at zero.
- [ ] Expose **Clear sequential playback** in the menu beside **Continue listening**. Confirm the show and explain the effect on current playback. Cancel leaves the card, position and audio untouched.
- [ ] After confirmation remove the saved place and card for that show. Record the clear durably, including offline, so ticket 07 can synchronize it. Preserve listening history, downloads, other shows’ positions and all manual queue entries.
- [ ] If the sequence is playing, allow the current episode to finish, update normal history, then stop. Cancel any pending advance, including a prefetched successor. Neither the sequence nor the manual queue may start at the end. Clearing an inactive show leaves other audio alone.
- [ ] Prevent stale checkpoints, native ends or pending retries from recreating a cleared place or replacing a newer selection. Verify the result after relaunch.
- [ ] Exercise confirm, cancel and dismissal through the full app in both themes, with larger text and accessible action names. Test native completion with JavaScript suspended after clearing, delayed events from the replaced episode and a nonempty queue.

## Approved iPhone mockups

Follow the approved layout and copy for the new controls. Keep existing TinCan behavior elsewhere. Use the spec for playback rules. Select a screen name to open the interactive mockup or a capture to see it at full size.

| Interactive screen | Dark | Light |
| --- | --- | --- |
| [05 · Change the start](../mockups.html#replace) | <a href="../screens/replace-dark.png"><img src="../screens/replace-dark.png" width="156" alt="05 · Change the start in dark mode"></a> | <a href="../screens/replace-light.png"><img src="../screens/replace-light.png" width="156" alt="05 · Change the start in light mode"></a> |
| [06 · Clear the sequence](../mockups.html#clear) | <a href="../screens/clear-dark.png"><img src="../screens/clear-dark.png" width="156" alt="06 · Clear the sequence in dark mode"></a> | <a href="../screens/clear-light.png"><img src="../screens/clear-light.png" width="156" alt="06 · Clear the sequence in light mode"></a> |
| [06 · Confirm clearing](../mockups.html#confirm-clear) | <a href="../screens/confirm-clear-dark.png"><img src="../screens/confirm-clear-dark.png" width="156" alt="06 · Confirm clearing in dark mode"></a> | <a href="../screens/confirm-clear-light.png"><img src="../screens/confirm-clear-light.png" width="156" alt="06 · Confirm clearing in light mode"></a> |
