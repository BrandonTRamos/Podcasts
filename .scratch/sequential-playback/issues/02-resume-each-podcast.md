# 02: Save and resume each show on iPhone

**What to build:** Save a separate place for each podcast on this iPhone. Resume that sequence from the podcast page or the restored mini player, even after playing other audio or restarting offline.

**Blocked by:** 01

**Status:** done

**Spec stories:** 14–20, 38, 41

[Feature spec](../spec.md) · [Testing decisions](../spec.md#testing-decisions) · [All approved iPhone mockups](../spec.md#approved-iphone-mockups)

**Prerequisites:** [01 · Play saved episodes in order](01-play-saved-episodes-in-order.md)

## Acceptance criteria

- [x] Keep a durable sequential playback position per signed-in listener and podcast, separate from normal episode history. Use the native player’s confirmed position during playback, completed seeks, pauses, interruptions, switches, transitions and backgrounding. Preserve unsent changes across restart for ticket 07.
- [x] Show **Continue listening** below the podcast heading and above the episode tabs. Include the episode title, elapsed time and duration when known. A single tap resumes at the saved timestamp with chronological advancement intact. Ticket 03 supplies the menu action beside the card.
- [x] Playing another podcast or book saves the old sequence and transfers control to the new audio. Regular Play, even on the same episode, cannot overwrite the saved sequence. Navigating between screens alone does not stop playback.
- [x] After a cold launch restore the last active sequence paused, with **Playing in order** in the mini player. Keep the normal launch tab. If native playback survived, retain its actual episode and position instead of applying an older snapshot.
- [x] Keep pending changes and restored audio private to the current account. Respect existing sign-out and unsubscribe cleanup. Reject late callbacks from a different session.
- [x] With full-app and native persistence tests, pause show A at 42 and 15:30, switch to B, a book and regular Play on A, then resume A at 15:30 and advance to 43 at zero. Repeat after an offline restart, a completed rewind, an interruption and an unconfirmed seek. Verify accessible card and mini player layouts in both themes with long titles and unknown duration.

## Approved iPhone mockups

Follow the approved layout and copy for the new controls. Keep existing TinCan behavior elsewhere. Use the spec for playback rules. Select a screen name to open the interactive mockup or a capture to see it at full size.

| Interactive screen | Dark | Light |
| --- | --- | --- |
| [03 · Resume a show](../mockups.html#resume) | <a href="../screens/resume-dark.png"><img src="../screens/resume-dark.png" width="156" alt="03 · Resume a show in dark mode"></a> | <a href="../screens/resume-light.png"><img src="../screens/resume-light.png" width="156" alt="03 · Resume a show in light mode"></a> |
| [02 · Now Playing](../mockups.html#playing) | <a href="../screens/playing-dark.png"><img src="../screens/playing-dark.png" width="156" alt="02 · Now Playing in dark mode"></a> | <a href="../screens/playing-light.png"><img src="../screens/playing-light.png" width="156" alt="02 · Now Playing in light mode"></a> |

## Comments

### 2026-12-14 · Implementation and local evidence

Native audio saves a complete checkpoint for each listener and podcast, plus a device-only selection. Ordinary history acknowledgments leave the sequence pending. An offline launch uses the signed-in account's existing cached episodes for metadata and order. A surviving native player takes precedence. Ticket 04 supplies the archive order and metadata for gaps, and ticket 07 handles remote synchronization. The menu and final caught-up behavior belong to tickets 03 and 06.

- Full-app tests cover 42 at 15:30, another show, a book, ordinary Play on 42, an offline restart, resuming 42 and advancing to 43 at zero. They also cover a locked advance beyond a stale screen, a paused rewind, sign-out with delayed reports, unsubscribe, and deleting a download.
- Swift tests read the journal through a fresh store after backgrounding, interruption, skip, end, successful and canceled seeks, a switch during a pending seek, and a Smart Speed handoff. Red tests exposed a requested seek being saved before it landed, an old end advancing past a rewind, and repeated offline checkpoints accumulating history writes. The corrected cases passed.
- The temporary Linux Swift 6.2 harness passed 105 tests across sequence playback, queue, journal, place and interruptions. It used fake engines, omitted Apple-only imports, adapted synchronous actor-isolated XCTest entry points for Linux, and excluded the Apple backup-attribute test. All edited Swift files passed syntax parsing.
- Both themes passed accessible-name and interaction checks. Headless Chromium measured the rendered test markup and app CSS at 320 × 700 with 16 and 20 px root text. The enlarged mode label initially overflowed by 18 px. After adjustment, the card and mini player had no horizontal overflow with long or short titles. This is a layout check on captured markup, not a device test.
- Node 24.24.0 passed `npm run check` (lint, both type checks and 1,137 tests across 85 files) and `npm run build`. The lockfile is unchanged.
- Xcode compilation and macOS tests remain for CI. Real locked playback, iOS suspension, Dynamic Type and TestFlight checks remain for ticket 08.

### 2026-12-14 · Integration with 04

The initial merge restored the unsaved episode as ordinary playback at zero and hid its resume card. The card and cold launch now use the same complete cached order. A pending keep delays sending that episode’s history while the checkpoint remains available for local playback.

- Full-app tests restore 21 paused at 0:14 after a failed keep and duplicate reaches. A second case restarts offline at 0:37 on 21, switches to ordinary playback on 401, resumes 21 while the feed is unavailable, then advances to 22 after repair. The library receives 22 and both episodes’ listening history. Episode 23 remains unsaved.
- A fresh Swift journal reader sees the finish of 20, the reaches of 21 and 22, and the checkpoint on 22 at zero. All 106 tests passed in the Linux Swift harness described above. The changed Swift files also passed syntax parsing.
- Node 24.24.0 passed `npm run check` with 1,155 tests across 87 files and `npm run build`. No live AppSync or physical iPhone checks were run.
