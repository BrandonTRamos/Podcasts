# 05: Continue offline and recover from failures

**What to build:** Play consecutive downloads in order offline. Stop at a missing or failed episode and let the listener retry or skip it explicitly, preserving their place across a restart.

**Blocked by:** 02, 04

**Status:** done

**Spec stories:** 29–33, 38, 41

[Feature spec](../spec.md) · [Testing decisions](../spec.md#testing-decisions) · [All approved iPhone mockups](../spec.md#approved-iphone-mockups)

**Prerequisites:** [02 · Save and resume each show on iPhone](02-resume-each-podcast.md) · [04 · Play through gaps in the saved library](04-play-through-library-gaps.md)

## Acceptance criteria

- [x] Use the last known episode order for the current listener and show. Play available local copies consecutively with no network, including while locked. Do not create new downloads or filter the order down to downloaded items.
- [x] When the next episode is unavailable, stop there even if a later episode is downloaded. Preserve its identity and 0:00 for a new start, or the last confirmed timestamp if playback failed partway through. Keep the blocked position on relaunch and on **Continue listening**.
- [x] Show the episode, a reason appropriate to the failure, confirmation that the place is saved, **Retry** and **Skip episode**. Keep messages and controls accessible in both themes with larger text. If the order is unknown, allow a retry without inventing a successor or claiming the listener is caught up.
- [x] Retry the same episode at the saved time. **Skip episode** advances once to the immediate known successor at zero without marking the failed episode played. Stop again on another failure. Do not consume the manual queue, silently skip ahead or mark a failed load finished.
- [x] Retain offline progress through connectivity changes and restart for the existing durable save flow. Ignore a late result from an abandoned retry after a skip, switch or new selection.
- [x] Test the full app and native player with 41, 42 and 44 downloaded and 43 unavailable. Verify 41 → 42 → stop at 43, restart offline and test both reconnect plus Retry and explicit Skip to 44. Include a midstream failure, two consecutive failures and an unavailable order.

## Approved iPhone mockups

Follow the approved layout and copy for the new controls. Keep existing TinCan behavior elsewhere. Use the spec for playback rules. Select a screen name to open the interactive mockup or a capture to see it at full size.

| Interactive screen | Dark | Light |
| --- | --- | --- |
| [04 · Offline](../mockups.html#offline) | <a href="../screens/offline-dark.png"><img src="../screens/offline-dark.png" width="156" alt="04 · Offline in dark mode"></a> | <a href="../screens/offline-light.png"><img src="../screens/offline-light.png" width="156" alt="04 · Offline in light mode"></a> |
| [03 · Resume a show](../mockups.html#resume) | <a href="../screens/resume-dark.png"><img src="../screens/resume-dark.png" width="156" alt="03 · Resume a show in dark mode"></a> | <a href="../screens/resume-light.png"><img src="../screens/resume-light.png" width="156" alt="03 · Resume a show in light mode"></a> |

## Comments

### 2026-12-14 · Implementation and local evidence

The native player checks for a copy at each turn, including when a stream was fetched ahead. It lets buffered audio continue offline. A missing copy, a stalled offline stream or a failed load leaves the same in-progress checkpoint in the journal. Reconnecting never skips or starts that episode. Retry and Skip episode use the native Play and Next commands. An incomplete order lookup offers only Retry and leaves the current player and last complete order intact.

- The Swift tests first reproduced playback of missing 43, an indefinite wait after stream failure and a stalled stream leaving the checkpoint at zero. After the fixes, 109 tests passed in a temporary Swift 6.2 Linux harness covering sequential playback, queue, journal, place and interruptions. The harness used fake engines, omitted Apple-only imports, stubbed chapter reading, adapted synchronous actor-isolated tests and excluded the Apple backup-attribute test. Both edited Swift files passed syntax parsing.
- Full-app tests drive the fake iPhone bridge and inject native failures. They cover downloaded 41 and 42 with the page hidden, stopping on 43, restarting offline, Continue listening, reconnect plus Retry and explicit Skip to downloaded 44. They check the download requests, the unchanged queue, history replay, a retry at 15:30, consecutive failures, and no Skip on the final episode. A delayed order retry initially undid a lock-screen skip. That result and a delayed audio failure are now ignored.
- In both themes, headless Chromium measured the rendered recovery panel with the app CSS, a long title, a 320 × 700 viewport and 16 and 20 px root text. Removing the duplicate offline notice restored the full player viewport. Controls had no horizontal overflow. The 44 px buttons sit side by side at 16 px and stack at 55 px high with vertical scrolling at 20 px.
- Node 24.24.0 passed `npm run check` with lint, both type checks and 1,160 tests across 87 files, and `npm run build`. The lockfile is unchanged.
- Xcode and the full macOS tests remain for CI. Actual locked audio, iOS suspension, VoiceOver and Dynamic Type remain for the TestFlight check in ticket 08. These tests use fake services and do not verify live cloud synchronization.

### 2026-12-14 · Integration with ticket 06

- The app test now follows a failed final episode through Retry at zero, playback and natural completion. Only the natural end shows **Caught up**. Both manual queue entries stay in order. The fake native player picks up the current download on each advance and records a feed-only episode once when reached.
- The native test reproduced two issues after completing the retry. Restoring offline without a copy showed a failure, and replay after reconnect started at the old end. The finished player now stays paused on restore and explicit Replay starts at zero. A missing unfinished episode still waits for listener action.
- Node 24.24.0 passed `npm run check` with four Vitest workers, 1,170 tests across 87 files, and `npm run build`. All four merged Swift files passed syntax parsing. The Linux Swift 6.2 harness described above passed 112 tests. Xcode, real iOS audio and live cloud sync remain unverified here.

### 2026-12-14 · Integration with ticket 03

Merged the integration branch at `61ca791`. Ticket 03's retry test had assumed automatic recovery. With ticket 05, losing the stream leaves playback blocked until an explicit Retry. The revised test reproduced a pending Retry starting after the listener cleared the show. Clearing now pauses a waiting load. Audio already playing can still finish.

- Full-app tests found that the clear dialog promised to finish a blocked episode. It now makes that promise only during playback. The tests clear unavailable 43 offline, clear a loading Retry, and deliver an earlier retry failure after confirming a replacement. They verify the saved place on restart and both manual queue entries in order.
- The Linux Swift 6.2 harness described above passed 117 tests. Fresh journal reads verified a clear after reconnect and late events, and a replacement after a delayed retry. Neither case recorded a completion or took a queue entry. All five Swift files touched across the branches passed syntax parsing.
- Node 24.24.0 with four Vitest workers passed `npm run check` (lint, both type checks and 1,182 tests across 87 files) and `npm run build`. Xcode, physical iPhone playback and live cloud sync were not exercised here.
