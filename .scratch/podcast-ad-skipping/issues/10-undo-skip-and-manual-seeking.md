# 10: Undo Skip and manual seeking

**What to build:** Let the pilot Listener hear a skipped passage immediately and intentionally seek into an ad without being bounced forward again.

**Blocked by:** 08 Automatic ad skipping

**Status:** done

- [x] Show a temporary Undo Skip action for actual automatic skips only. Return to the skipped interval’s start and suppress that break for the current pass. Re-arm it on a later ordinary pass.
- [x] Treat deliberate navigation into a break as an override. Preserve automatic resume behavior and cancel pending skips immediately when the Listener turns the preference off.
- [x] Bind Undo to the correct recording, including a trailing skip after queue advancement. Never rewind the next episode, expose another account’s action or duplicate queue advancement.
- [x] Automate player and UI tests for repeated skips, manual rewind, Chapters, show-note links, lock-screen seeking, stale actions, account changes and the end of a queue.

## Comments

- Implemented for the integration branch. The integration pull request delivers the feature to main.
- Native playback offers the most recent actual skip for 15 seconds. The bridge receives an opaque action token. Manual seeks, including timestamps that load another episode, override the contiguous break for this pass. Automatic resume and later passes still skip.
- A trailing Undo replays the pinned recording, keeps its completion and returns to the interrupted successor at its source time without taking it again. Expiry, selection changes, account changes, disabling and source replacement invalidate stale actions.
- Local checks passed for the web and backend suite (1,718 passed, one skipped), build and Capacitor sync. A temporary Linux harness ran 72 QueuePlayer tests and one synthetic PCM marker check with Apple-only dependencies substituted or excluded. Both Xcode targets include the new playback state file. The full Apple audio tests and unsigned compile require macOS. Ticket 12 covers device verification.
