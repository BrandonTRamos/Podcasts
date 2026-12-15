# 07: Sync private positions across devices

**What to build:** Resume each podcast on another iPhone signed into the same TinCan account. Keep replacements, clears and caught-up status consistent while isolating listeners who share a device or a subscription.

**Blocked by:** 03, 06

**Status:** ready-for-agent

**Spec stories:** 37–41

[Feature spec](../spec.md) · [Testing decisions](../spec.md#testing-decisions) · [All approved iPhone mockups](../spec.md#approved-iphone-mockups)

**Prerequisites:** [03 · Replace or clear a saved sequence](03-replace-or-clear-sequential-playback.md) · [06 · Stop when caught up and offer new releases](06-catch-up-and-offer-new-releases.md)

## Acceptance criteria

- [ ] Sync one sequential playback position per authenticated listener and podcast. Distinguish an in-progress place, a caught-up boundary and an explicit clear. Preserve the episode, confirmed timestamp and device change time needed to reconcile each change independently of regular episode history.
- [ ] On a fresh installation or another device, recover the saved place, replacement, clear or first new release on the correct show page. Do not auto-start audio, reset the manual queue or treat regular Play as a sequence update.
- [ ] Replay pending native changes in order after reconnect or restart. Acknowledge durable changes only after the backend answers. Use the most recent device change time per listener and podcast, including intentional rewinds. Older offline writes, retries and stale reads cannot revive cleared or replaced positions.
- [ ] Enforce ownership for all reads, writes, lists and live updates, including the referenced podcast and episode. Scope local caches and pending changes to the active account. Reject late results across account switches and honor existing sign-out and unsubscribe behavior. Preserve existing library, queue, audiobook and download data on upgrade.
- [ ] Test two devices for one listener and two accounts following the same feed. Cover offline restart, competing edits, a delayed old save after clear, a newer rewind, repeated delivery, a new release after catch-up and account switching on one phone. Verify real authorization and persistence using isolated test data wherever fakes cannot prove them.
- [ ] Compare the restored card, confirmed removal and first new release with the approved references in both themes. Confirm that no title, time or control from the previous listener survives account switching.

## Approved iPhone mockups

Follow the approved layout and copy for the new controls. Keep existing TinCan behavior elsewhere. Use the spec for playback rules. Select a screen name to open the interactive mockup or a capture to see it at full size.

| Interactive screen | Dark | Light |
| --- | --- | --- |
| [03 · Resume a show](../mockups.html#resume) | <a href="../screens/resume-dark.png"><img src="../screens/resume-dark.png" width="156" alt="03 · Resume a show in dark mode"></a> | <a href="../screens/resume-light.png"><img src="../screens/resume-light.png" width="156" alt="03 · Resume a show in light mode"></a> |
| [06 · Confirm clearing](../mockups.html#confirm-clear) | <a href="../screens/confirm-clear-dark.png"><img src="../screens/confirm-clear-dark.png" width="156" alt="06 · Confirm clearing in dark mode"></a> | <a href="../screens/confirm-clear-light.png"><img src="../screens/confirm-clear-light.png" width="156" alt="06 · Confirm clearing in light mode"></a> |
| [08 · New release](../mockups.html#new-release) | <a href="../screens/new-release-dark.png"><img src="../screens/new-release-dark.png" width="156" alt="08 · New release in dark mode"></a> | <a href="../screens/new-release-light.png"><img src="../screens/new-release-light.png" width="156" alt="08 · New release in light mode"></a> |
