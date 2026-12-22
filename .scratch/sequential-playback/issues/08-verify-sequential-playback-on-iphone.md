# 08: Verify the full experience on iPhone

**What to build:** Verify the integrated feature on a physical iPhone through TestFlight. Record what the listener heard and saw, with separate evidence for automated and physical checks.

**Blocked by:** 05, 07

**Status:** done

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

## Comments

### 2026-12-14 · Before deployment at `7e5d04d`

- [Integration PR #205](https://github.com/BrandonTRamos/Podcasts/pull/205) passed all four checks. CI ran 1,196 app, backend and build tests and 437 Swift tests, synced the web bundle and compiled the unsigned iOS app. A clean Node 24.24.0 install left the lockfile unchanged. Local `npm run check` and `npm run build` passed. [Ticket 07](07-sync-private-sequential-positions.md#isolated-aws-verification) records separate sandbox authorization and sync evidence.
- Compared all nine views in both themes using Linux WebKit 27.2, the app and fake iPhone services. Tested 390 × 844 at 16 px and 320 × 700 at 20 px with simulated 47/34 px top/bottom insets. Long titles wrapped and the smaller player scrolled. New action targets measured at least 44 × 44 CSS px. Named controls worked for ordinary Play at 15:30, sequential start at zero, Next, skips, effects toggles, resume, replacement, cancellation, clear, Retry, Skip episode and the first new release. Queue still showed 44 then 43.
- **Needs retest.** On the final row, even at maximum scroll, the tabs intercepted Add to queue at both sizes. The mini player also covered Play next. Download was obscured at 320 px. Play from here remained reachable.

### Prepared phone fixtures · No physical checks yet

Two local RSS feeds and 494 synthetic MP3s remain outside Git and unpublished. All decoded with cues every five seconds. Local feed handlers with fake HTTP and storage verified ingestion, archive paging, search, keeping and refresh. Use an authorized HTTPS base with byte ranges for the audio.

- Signal Lab (`signal.xml`) starts at 41–50. Pause 42 midway, mark 43 played and append 44 then 43 to the queue. At 1× with Smart Speed off, expect the spoken starts of 43 and 44 about 20 and 40 seconds after starting 42 from zero. Use 45 for longer controls. Download 46, 47 and 49 only. Test the stop at 48, restart, Skip and a second run for Retry. After 50 finishes, replace the same feed with `later/signal.xml` and refresh for 51–53.
- Archive Lab (`archive.xml`) initially saves 401–500. Search the feed for Beacon and add only 20. Expect 21 then 22, each 15 seconds apart, with 23 still unsaved.

Wait for the compatible backend on `main` and verify the matching commit and TestFlight build before involving the owner. Preserve the installation and pending data. Build, iOS version, actual locked duration, audible transitions, hardware controls, interruptions, device layout, offline recovery and account checks all remain unverified on a phone.

### 2026-12-21 · Closed without the physical checks

Closed at the owner's request on 2026-12-21, without the checks that are still unticked. That says nothing about whether they would pass: no record of them on a phone exists. A fault found in normal use becomes a new ticket. The episode menu covered by the tabs and mini player, marked "Needs retest" above, wasn't retested here either.
