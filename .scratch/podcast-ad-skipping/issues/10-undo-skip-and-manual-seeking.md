# 10: Undo Skip and manual seeking

**What to build:** Let the pilot Listener hear a skipped passage immediately and intentionally seek into an ad without being bounced forward again.

**Blocked by:** 08 Automatic ad skipping

**Status:** ready-for-agent

- [ ] Show a temporary Undo Skip action for actual automatic skips only. Return to the skipped interval’s start and suppress that break for the current pass. Re-arm it on a later ordinary pass.
- [ ] Treat deliberate navigation into a break as an override. Preserve automatic resume behavior and cancel pending skips immediately when the Listener turns the preference off.
- [ ] Bind Undo to the correct recording, including a trailing skip after queue advancement. Never rewind the next episode, expose another account’s action or duplicate queue advancement.
- [ ] Automate player and UI tests for repeated skips, manual rewind, Chapters, show-note links, lock-screen seeking, stale actions, account changes and the end of a queue.
