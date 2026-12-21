# 05: Drag to reorder the queue

**What to build:** A listener drags a queued episode by its handle to any place in the queue, with the other rows making room. Tapping the handle still opens the menu.

**Blocked by:** 04 (Compact queue rows with a menu)

**Status:** done

**Spec stories:** 23, 24, 25, 26, 27, 34, 35, 36, 42

[Spec](../spec.md) · [Mockups](../mockups.html)

- [x] Prefactor first, in its own commit: separate the parts of the library's drag that the Queue can share from those about library sections, and let a press start without a hold. The library's drag tests pass unchanged. There is no second drag implementation.
- [x] The menu button becomes the handle. Moving it past the existing slop starts a drag at once, with no hold. A shorter touch opens the menu. Touches on it never scroll the page or pull to refresh.
- [x] The row lifts and follows the finger, a gap shows where it will land, and the page scrolls near the top and bottom, clear of the mini player and tabs.
- [x] A drop makes one move in the listening store. A drop in place makes none. The result syncs to another device and works offline.
- [x] If the queue changes during a drag, the rows follow it, and the drop is placed beside its neighbor as the spec says. If the dragged episode has left the queue, nothing moves.
- [x] A touch the system cancels, or the app being hidden, puts the row back and saves nothing.
- [x] A drag never opens or plays an episode, and an open menu closes when one starts. Reduced motion stops the sliding.
- [x] Whole-app tests cover each of these with measured rows, as the library order tests do, including moves to both ends and a change from another device mid-drag.
- [x] Tried in WebKit with touch, in both themes, with a queue longer than the screen.

## Comments

**In WebKit** at 390 × 844 and 320 × 568, light and dark, with 14 episodes and long titles: a drag down one place, one from the top to the end and one back scroll as they should, and the gap at the end stays clear of the mini player. A tap, and a touch that moves 6 px, open the menu. Hiding the app, a cancelled touch, and the episode leaving or moving in the queue mid-drag were tried too, as was a drag in the library. How it feels under iOS's own scrolling is for ticket 07.

**How it is shared**: `listDrag.ts` has the drag for any list, and `libraryDrag.ts` what is about sections. `holdToDrag.ts` can start a press without a hold.

**Choices where the spec leaves room**

- The move is made as the finger lifts, and the row then glides into place. The library still makes its own after the glide.
- The gap always shows where a drop would land. If the queue changes, it stays with its neighbor, or goes back to the episode's own place when neither neighbor is left.
- If another device moves the dragged episode, dropping it in the gap at its new place changes nothing.
- When the dragged episode leaves the queue, its card goes at once, and the rest of the touch does nothing.
- A finger past either end of the list drops it at that end.
- A row, held or not, is ticket 02's `EpisodeCard`: swapping it for another element mid-drag would take the touch's target out of the page.
- The button keeps its name, "More actions for" and the title. A drag announces nothing, as only moves from the menu were asked to.

**After review**

- `holdToDrag.ts` is now `pressToDrag.ts`, and what every gesture shares, such as `claimFinger`, is in `finger.ts`.
- `MoreActions` keeps its `handle` and `closed` props. The handle and the menu are one button, and a drag begun on it is the one touch that the menu's own closing on a tap elsewhere can't see. Taking the two apart would need a second component or more state, not less.
