# 06: Stop when caught up and offer new releases

**What to build:** Stop at the latest release, remember where the listener finished and offer the first subsequent release when the podcast updates.

**Blocked by:** 02, 04

**Status:** done

**Spec stories:** 34–36, 41

[Feature spec](../spec.md) · [Testing decisions](../spec.md#testing-decisions) · [All approved iPhone mockups](../spec.md#approved-iphone-mockups)

**Prerequisites:** [02 · Save and resume each show on iPhone](02-resume-each-podcast.md) · [04 · Play through gaps in the saved library](04-play-through-library-gaps.md)

## Acceptance criteria

- [x] On natural completion of the final available episode, save its identity as the caught-up boundary and stop. Preserve the manual queue and the normal completed listening state. Never infer completion from a failed lookup, missing download or partial page.
- [x] Show **Caught up** in the finished player with no next title or enabled episode Next action. Hide **Continue listening** on the show page while caught up. Retain this state across relaunch and normal play of other audio.
- [x] On refresh, compare the available order with the remembered boundary. If 51–53 appeared after 50, offer 51 at 0:00 with **New episode**, regardless of its normal listening history. Refresh alone must not start audio or change the current player.
- [x] One tap starts 51 from zero and continues to 52 and 53. Do not advance the saved boundary merely because a newer release arrived. Repeated refreshes without new releases do not cause replays or duplicate cards.
- [x] Exercise a locked final transition, a nonempty manual queue, restart, repeated and partial refreshes, and multiple new releases through app, native and feed tests. Check both approved layouts in both themes with long titles, accessible labels and large text.

## Approved iPhone mockups

Follow the approved layout and copy for the new controls. Keep existing TinCan behavior elsewhere. Use the spec for playback rules. Select a screen name to open the interactive mockup or a capture to see it at full size.

| Interactive screen | Dark | Light |
| --- | --- | --- |
| [07 · Caught up](../mockups.html#caught-up) | <a href="../screens/caught-up-dark.png"><img src="../screens/caught-up-dark.png" width="156" alt="07 · Caught up in dark mode"></a> | <a href="../screens/caught-up-light.png"><img src="../screens/caught-up-light.png" width="156" alt="07 · Caught up in light mode"></a> |
| [08 · New release](../mockups.html#new-release) | <a href="../screens/new-release-dark.png"><img src="../screens/new-release-dark.png" width="156" alt="08 · New release in dark mode"></a> | <a href="../screens/new-release-light.png"><img src="../screens/new-release-light.png" width="156" alt="08 · New release in light mode"></a> |

## Comments

### 2026-12-14 · Implementation and local evidence

The final natural end stores `sequenceState: "caughtUp"` alongside the existing episode ID, confirmed seconds, owner and change time. Earlier checkpoints without the field remain in progress. The full and mini players show **Caught up**. A cold launch restores the finished episode paused, even when newer episodes are already cached. Refresh alone leaves the active player untouched. Tapping the offer starts the first new release at zero.

- Full-app tests cover a locked end with a nonempty queue, normal played history, cold and offline restart, ordinary Play, repeated refreshes and 50 → 51 → 52 → 53. A failed lookup preserves the boundary. A feed-only 51 enters the library on tap, and 52 waits for its turn. A fresh offer also works when device storage refuses the new cache.
- Feed client tests use the Amplify adapter with simulated GraphQL responses. They cover overlapping pages and a live 53 arriving before the archive completes. The race initially offered the later episode. A fresh lookup now finds 51 before making an offer.
- A temporary Linux Swift 6.2 harness passed 108 tests across sequence playback, queue, journal, place and interruptions. It used fake engines and stand-ins for Apple APIs, adapted synchronous XCTest methods for Linux and excluded the Apple backup-attribute test. All four changed Swift files passed syntax parsing.
- Both themes passed accessible-name checks. Headless Chromium measured the rendered app test markup and CSS at 320 × 700 with 16 and 20 px root text. The long titles, finished player controls and new release card fit without horizontal overflow or clipping. Ticket 03 supplies the card menu.
- Node 24.24.0 passed `npm run check` (lint, type checks and 1,165 tests across 87 files) and `npm run build`. The lockfile is unchanged.
- Xcode compilation and macOS tests remain for CI. Live AppSync, physical lock-screen behavior, iOS Dynamic Type and TestFlight were not exercised here. Ticket 08 covers the phone checks.
