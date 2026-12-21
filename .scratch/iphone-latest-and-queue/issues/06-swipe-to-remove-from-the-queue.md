# 06: Swipe to remove from the queue

**What to build:** Swiping a queued episode left uncovers Remove. Tapping that takes the episode off the queue.

**Blocked by:** 05 (Drag to reorder the queue), as the two gestures share a row and must not compete

**Status:** done

**Spec stories:** 28, 29, 30, 36, 42

[Spec](../spec.md) · [Mockups](../mockups.html)

- [x] A leftward, mostly horizontal movement on a row, other than on its handle, uncovers Remove. Letting go past half its width leaves it open, and otherwise it closes. A swipe right on a closed row does nothing.
- [x] Only a tap on Remove removes, however long the swipe. The removal saves and syncs as the menu's does, and focus moves as it does there.
- [x] One row is open at a time. A tap elsewhere, a scroll, a drag, a queue change or leaving the screen closes it. That tap does nothing else.
- [x] A swipe never opens or plays the episode, scrolls the page or pulls to refresh. A mostly vertical movement scrolls as usual. A cancelled touch closes the row.
- [x] Until uncovered, Remove can't be reached by the keyboard or VoiceOver, which have it in the menu. Reduced motion stops the sliding.
- [x] Remove is legible in both themes, and named for its episode.
- [x] Whole-app tests cover each of these. Tried in WebKit with touch, in both themes.

## Comments

**In WebKit** with touch at 390 × 844 and 320 × 568, light and dark, with long titles and the mini player: every way of closing, a diagonal swipe at the top of the page, a cancelled touch, a drag of the open row, and a removal. Pulling to refresh, the menu and ticket 05's own drag checks still work. White on the mockup's red has a contrast of 6.5 to 1 in both themes. How it feels under iOS's own scrolling is for ticket 07.

**How it works**: `swipeRow.ts` has the swipe, and says so to pulling to refresh through `claimFinger` in `holdToDrag.ts`, as a drag does. A row's card is now an element inside its `<li>`, so that it can slide over Remove.

**Choices where the spec leaves room**

- An open row closes as a finger comes down elsewhere, not as it lifts. That touch can still scroll, drag a handle or swipe another row, but a tap does nothing more, on a tab or the gear too.
- An open row can be swiped back right, from Remove as well. That doesn't press Remove.
- The row stops at Remove's width, however long the swipe.
- A swipe right on a closed row is left alone rather than claimed, which keeps it free for going back later.
- The app being hidden, or a second finger, closes the row, as a cancelled touch does.
- With less motion asked for, the row still follows the finger, but opens and shuts at once.

**After review**

- A row closed by a queue change, a scroll or the app being hidden, with a finger resting on it, opened again as that finger moved. The rest of that touch now does nothing.
