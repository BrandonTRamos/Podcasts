# 08: Verify the full experience on iPhone

**What to build:** Verify the integrated feature on a physical iPhone through TestFlight. Record what the listener heard and saw, with separate evidence for automated and physical checks.

**Blocked by:** 05, 07

**Status:** ready-for-agent

**Spec stories:** 1–41

[Feature spec](../spec.md) · [Testing decisions](../spec.md#testing-decisions) · [All approved iPhone mockups](../spec.md#approved-iphone-mockups)

**Prerequisites:** [05 · Continue offline and recover from failures](05-recover-offline-sequential-playback.md) · [07 · Sync private positions across devices](07-sync-private-sequential-positions.md)

## Acceptance criteria

- [ ] Review automated app, Swift and backend results for the integrated revision first. Prepare short controlled episodes, a nonempty manual queue including an overlapping episode and an archive gap. Verify the TestFlight build, commit and compatible deployed backend before involving the owner. Preserve the existing installation and pending data.
- [ ] Compare all linked screens with the approved mockups in light and dark modes. Check long titles, larger text, safe areas, control names and touch targets. Confirm ordinary Play and Queue remain available and familiar.
- [ ] Start at a partially heard episode. Verify zero starts, a previously played successor and successive automatic transitions with the phone locked. Exercise app, lock-screen and headphone Next, an interruption, time skips, speed and effects. Keep the locked check brief using short episodes. Verify the audible result, player metadata, history and unchanged queue.
- [ ] Check the transition to a previously unsaved archive episode. Switch shows, play an episode normally and switch to a book. Verify independent places, cold restoration paused, one-tap resume, replacement and cancellation, and clearing during playback followed by a stop.
- [ ] Try consecutive downloads offline with a missing episode before another download. Check restart, Retry after reconnection and explicit Skip. Verify no automatic downloads. Finish the latest episode and check that the first of several later releases is offered without starting automatically.
- [ ] Confirm resume after sync and account isolation using safe test data. Use service and app evidence for scenarios that cannot be reproduced on the available phone. State explicitly which scenarios had physical verification.
- [ ] Follow the repository’s phone-check guidance. Record the build, iOS version, actual locked duration, observed outcomes, failures, fixes, retests and remaining gaps under Comments. Keep personal screenshots, private URLs and raw logs out of the repository. Leave unverified physical checks unticked.

## Approved iPhone mockups

Follow the approved layout and copy for the new controls. Keep existing TinCan behavior elsewhere. Use the spec for playback rules. Select a screen name to open the interactive mockup or a capture to see it at full size.

| Interactive screen | Dark | Light |
| --- | --- | --- |
| [01 · Start here](../mockups.html#start) | <a href="../screens/start-dark.png"><img src="../screens/start-dark.png" width="156" alt="01 · Start here in dark mode"></a> | <a href="../screens/start-light.png"><img src="../screens/start-light.png" width="156" alt="01 · Start here in light mode"></a> |
| [02 · Now Playing](../mockups.html#playing) | <a href="../screens/playing-dark.png"><img src="../screens/playing-dark.png" width="156" alt="02 · Now Playing in dark mode"></a> | <a href="../screens/playing-light.png"><img src="../screens/playing-light.png" width="156" alt="02 · Now Playing in light mode"></a> |
| [03 · Resume a show](../mockups.html#resume) | <a href="../screens/resume-dark.png"><img src="../screens/resume-dark.png" width="156" alt="03 · Resume a show in dark mode"></a> | <a href="../screens/resume-light.png"><img src="../screens/resume-light.png" width="156" alt="03 · Resume a show in light mode"></a> |
| [04 · Offline](../mockups.html#offline) | <a href="../screens/offline-dark.png"><img src="../screens/offline-dark.png" width="156" alt="04 · Offline in dark mode"></a> | <a href="../screens/offline-light.png"><img src="../screens/offline-light.png" width="156" alt="04 · Offline in light mode"></a> |
| [05 · Change the start](../mockups.html#replace) | <a href="../screens/replace-dark.png"><img src="../screens/replace-dark.png" width="156" alt="05 · Change the start in dark mode"></a> | <a href="../screens/replace-light.png"><img src="../screens/replace-light.png" width="156" alt="05 · Change the start in light mode"></a> |
| [06 · Clear the sequence](../mockups.html#clear) | <a href="../screens/clear-dark.png"><img src="../screens/clear-dark.png" width="156" alt="06 · Clear the sequence in dark mode"></a> | <a href="../screens/clear-light.png"><img src="../screens/clear-light.png" width="156" alt="06 · Clear the sequence in light mode"></a> |
| [06 · Confirm clearing](../mockups.html#confirm-clear) | <a href="../screens/confirm-clear-dark.png"><img src="../screens/confirm-clear-dark.png" width="156" alt="06 · Confirm clearing in dark mode"></a> | <a href="../screens/confirm-clear-light.png"><img src="../screens/confirm-clear-light.png" width="156" alt="06 · Confirm clearing in light mode"></a> |
| [07 · Caught up](../mockups.html#caught-up) | <a href="../screens/caught-up-dark.png"><img src="../screens/caught-up-dark.png" width="156" alt="07 · Caught up in dark mode"></a> | <a href="../screens/caught-up-light.png"><img src="../screens/caught-up-light.png" width="156" alt="07 · Caught up in light mode"></a> |
| [08 · New release](../mockups.html#new-release) | <a href="../screens/new-release-dark.png"><img src="../screens/new-release-dark.png" width="156" alt="08 · New release in dark mode"></a> | <a href="../screens/new-release-light.png"><img src="../screens/new-release-light.png" width="156" alt="08 · New release in light mode"></a> |
