# 04: Compact queue rows with a menu

**What to build:** Each queued episode is one compact row. Tapping it opens show notes, tapping its artwork plays it, and a menu moves or removes it. The top of the Queue says how much is queued.

**Blocked by:** 01 (Return to your place in a list)

**Status:** done

**Spec stories:** 21, 22, 31, 32, 33, 34, 35, 37, 38, 39, 40, 41, 45

[Spec](../spec.md) · [Mockups](../mockups.html)

- [x] A row has artwork, title, podcast and length, then one menu button. Downloaded and "Not available offline" show as text. The arrows, Remove button and "i" are gone from it.
- [x] Tapping the row opens show notes. Tapping the artwork, marked with a play icon, plays the episode from its saved place and takes it off the queue. That button is named for its episode, works with no picture, and is disabled when the episode isn't available offline.
- [x] The menu has View show notes, Move up, Move down and Remove, in that order. Move up is disabled on the first row, and Move down on the last. The menu isn't hidden by the bars at the foot of the screen.
- [x] The menu button uses the usual "more" icon for now, as each merge reaches the phone and a handle that can't be dragged would mislead. Ticket 05 makes it the handle.
- [x] After a move, a status announces the title and its new place, and focus stays on that row's menu button. After a removal, focus goes to the next row's button, the one before, or the heading.
- [x] The header shows the number of episodes and their total length, added before rounding. It shows only the count if any length isn't known, and nothing for an empty queue. One episode reads "1 episode".
- [x] An empty queue says: "Nothing queued. Add episodes from their menu with Play next or Add to queue."
- [x] Moves and removals save, sync to another device and work offline as before, and leave **Sequential playback** alone.
- [x] Whole-app tests cover each of these. The existing Queue tests use the new controls and keep what they check about order, playback and sync.
- [x] Matches the mockup of the Queue, but for the handle, swipe and header line that tickets 03, 05 and 06 bring, in WebKit at 390 × 844 and 320 × 568, in both themes, with long titles.

## Comments

**In WebKit** at 390 × 844 and 320 × 568, light and dark: the first, a middle and the last row's menus open clear of the bars. A row moved step by step down the list stays in sight, with the focus on its menu button. Long titles wrap, and nothing runs off the side.

**Found on the way**

- The menu was scrolled to while still small and raised, so its foot ended up to 8 px under the mini player. It now goes 1rem further. This is the panel every menu shares, so the others gain it too.
- After a move, the list scrolls if the row would otherwise land under the bars. The slide is now measured within the list, so this scroll isn't mistaken for rows moving.

**Choices where the spec leaves room**

- The menu button is named "More actions for" and the title.
- A length a feed gives as 0 counts as unknown: the row leaves it out, and the header shows only the count.
- A tap on a row that closes an open menu does only that, as on the rows of ticket 02. That ticket makes an `EpisodeCard` for the row's tap; it had not merged when this was finished. Whichever merges second should have the Queue use it.
- A removal announces nothing, as only moves were asked for. The focus going to the next row says enough.
