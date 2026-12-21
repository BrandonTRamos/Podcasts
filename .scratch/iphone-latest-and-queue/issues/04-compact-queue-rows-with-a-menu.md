# 04: Compact queue rows with a menu

**What to build:** Each queued episode is one compact row. Tapping it opens show notes, tapping its artwork plays it, and a menu moves or removes it. The top of the Queue says how much is queued.

**Blocked by:** 01 (Return to your place in a list)

**Status:** ready-for-agent

**Spec stories:** 21, 22, 31, 32, 33, 34, 35, 37, 38, 39, 40, 41, 45

[Spec](../spec.md) · [Mockups](../mockups.html)

- [ ] A row has artwork, title, podcast and length, then one menu button. Downloaded and "Not available offline" show as text. The arrows, Remove button and "i" are gone from it.
- [ ] Tapping the row opens show notes. Tapping the artwork, marked with a play icon, plays the episode from its saved place and takes it off the queue. That button is named for its episode, works with no picture, and is disabled when the episode isn't available offline.
- [ ] The menu has View show notes, Move up, Move down and Remove, in that order. Move up is disabled on the first row, and Move down on the last. The menu isn't hidden by the bars at the foot of the screen.
- [ ] The menu button uses the usual "more" icon for now, as each merge reaches the phone and a handle that can't be dragged would mislead. Ticket 05 makes it the handle.
- [ ] After a move, a status announces the title and its new place, and focus stays on that row's menu button. After a removal, focus goes to the next row's button, the one before, or the heading.
- [ ] The header shows the number of episodes and their total length, added before rounding. It shows only the count if any length isn't known, and nothing for an empty queue. One episode reads "1 episode".
- [ ] An empty queue says: "Nothing queued. Add episodes from their menu with Play next or Add to queue."
- [ ] Moves and removals save, sync to another device and work offline as before, and leave **Sequential playback** alone.
- [ ] Whole-app tests cover each of these. The existing Queue tests use the new controls and keep what they check about order, playback and sync.
- [ ] Matches the mockup of the Queue, but for the handle, swipe and header line that tickets 03, 05 and 06 bring, in WebKit at 390 × 844 and 320 × 568, in both themes, with long titles.
