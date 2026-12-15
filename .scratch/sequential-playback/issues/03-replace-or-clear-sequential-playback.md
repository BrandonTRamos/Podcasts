# 03: Replace or clear a saved sequence

**What to build:** Let a listener change the starting point or remove one show’s saved sequence deliberately, without losing listening history or interrupting unrelated audio.

**Blocked by:** 02

**Status:** done

**Spec stories:** 21–24, 41

[Feature spec](../spec.md) · [Testing decisions](../spec.md#testing-decisions) · [All approved iPhone mockups](../spec.md#approved-iphone-mockups)

**Prerequisites:** [02 · Save and resume each show on iPhone](02-resume-each-podcast.md)

## Acceptance criteria

- [x] When **Play from here** targets a different episode on a show with a saved place, show the proposed start, the current episode and saved time, and the 0:00 starting time. Cancel or dismiss without changing audio, mode or saved state. Confirm to replace only this show’s place and start the chosen episode at zero.
- [x] Expose **Clear sequential playback** in the menu beside **Continue listening**. Confirm the show and explain the effect on current playback. Cancel leaves the card, position and audio untouched.
- [x] After confirmation remove the saved place and card for that show. Record the clear durably, including offline, so ticket 07 can synchronize it. Preserve listening history, downloads, other shows’ positions and all manual queue entries.
- [x] If the sequence is playing, allow the current episode to finish, update normal history, then stop. Cancel any pending advance, including a prefetched successor. Neither the sequence nor the manual queue may start at the end. Clearing an inactive show leaves other audio alone.
- [x] Prevent stale checkpoints, native ends or pending retries from recreating a cleared place or replacing a newer selection. Verify the result after relaunch.
- [x] Exercise confirm, cancel and dismissal through the full app in both themes, with larger text and accessible action names. Test native completion with JavaScript suspended after clearing, delayed events from the replaced episode and a nonempty queue.

## Approved iPhone mockups

Follow the approved layout and copy for the new controls. Keep existing TinCan behavior elsewhere. Use the spec for playback rules. Select a screen name to open the interactive mockup or a capture to see it at full size.

| Interactive screen | Dark | Light |
| --- | --- | --- |
| [05 · Change the start](../mockups.html#replace) | <a href="../screens/replace-dark.png"><img src="../screens/replace-dark.png" width="156" alt="05 · Change the start in dark mode"></a> | <a href="../screens/replace-light.png"><img src="../screens/replace-light.png" width="156" alt="05 · Change the start in light mode"></a> |
| [06 · Clear the sequence](../mockups.html#clear) | <a href="../screens/clear-dark.png"><img src="../screens/clear-dark.png" width="156" alt="06 · Clear the sequence in dark mode"></a> | <a href="../screens/clear-light.png"><img src="../screens/clear-light.png" width="156" alt="06 · Clear the sequence in light mode"></a> |
| [06 · Confirm clearing](../mockups.html#confirm-clear) | <a href="../screens/confirm-clear-dark.png"><img src="../screens/confirm-clear-dark.png" width="156" alt="06 · Confirm clearing in dark mode"></a> | <a href="../screens/confirm-clear-light.png"><img src="../screens/confirm-clear-light.png" width="156" alt="06 · Confirm clearing in light mode"></a> |

## Comments

### 2026-12-14 · Implementation and local evidence

The replacement prompt uses the live sequence when a native advance has beaten its journal read. It uses the saved sequence when another recording is playing. Confirming starts the proposed episode at zero. Clearing targets one listener and podcast and writes a pending `sequence` record with `sequenceState: "cleared"`. The device retains the last confirmed episode and seconds for ticket 07. The clear survives relaunch without restoring the card.

- Full-app tests exercise Cancel, backdrop dismissal, confirmation and accessible names in both themes. They cover an offline clear while another show plays, delayed checkpoint reads and archive responses, cold launch, preserving a download and the manual queue, finishing with JavaScript suspended in the fake, and returning to the queue with explicit Play.
- The first runs exposed a stale replacement time, an old lookup restarting a cleared sequence, and ordinary Play on the same episode leaving the queue disabled. The archive ordering test now confirms the second deliberate start. A separate account-switch test timed out under concurrent load and passed on a focused rerun.
- The Swift tests reproduced an outstanding network retry after clear. The fixed player cancels that retry and drops a prefetched successor while letting a playing recording finish. Fresh journal readers verify the clear, normal history, the unaffected show and a newer selection after delayed callbacks.
- All 109 tests in a temporary Linux Swift 6.2 harness passed. It exercised the queue, sequence player, journal, place and interruptions with fake engines, omitted Apple-only imports and the backup-attribute test, and adapted XCTest entry points for Linux. All edited Swift files passed syntax parsing.
- Headless Chromium measured the full-app test markup and app CSS for the menu and both dialogs at 320 × 700 with 16 and 20 px root text in each theme. The long-title prompt scrolls vertically as needed. There was no horizontal overflow.
- A second full run timed out in a backend runtime test. With Node 24.24.0 and `VITEST_MAX_WORKERS=4`, `npm run check` passed lint, both type checks and 1,163 tests in 87 files with unchanged timeouts. `npm run build` passed.
- Xcode compilation and macOS tests remain for CI. Real iOS suspension, Dynamic Type, hardware controls and TestFlight verification remain for ticket 08.

### 2026-12-14 · Combined checks with ticket 06

Merged the integration branch at `7a4de94`. Both the caught-up boundary and the explicit clear use the existing optional `sequenceState`. A clear replaces the boundary and removes the active selection. Clearing the new-release offer leaves the finished episode paused. The dialog explains that history and the queue are preserved, since the episode has already finished.

- The first app runs found an incorrect promise to finish an already finished episode and a fake bridge that reported **Caught up** after a clear. The corrected tests cover clearing while playing, clearing the offer for 51 after finishing 50, receiving 52, restarting, and preserving the played state and the whole queue.
- A fresh Swift journal reader verified that clearing a caught-up show survives a duplicate end and backgrounding without taking a queue entry. The Linux Swift 6.2 harness described above passed 112 tests. Syntax parsing passed for all Swift files changed by ticket 03.
- Headless Chromium measured the rendered long-title new-release card with its menu open at 320 × 700 in both themes, with 16 and 20 px root text. The card, title, time and controls had no horizontal overflow.
- Node 24.24.0 with four Vitest workers passed `npm run check` (lint, both type checks and 1,174 tests across 87 files) and `npm run build`. Xcode and physical iPhone checks remain outstanding.
