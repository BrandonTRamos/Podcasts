# 05: Drag to reorder the queue

**What to build:** A listener drags a queued episode by its handle to any place in the queue, with the other rows making room. Tapping the handle still opens the menu.

**Blocked by:** 04 (Compact queue rows with a menu)

**Status:** ready-for-agent

**Spec stories:** 23, 24, 25, 26, 27, 34, 35, 36, 42

[Spec](../spec.md) · [Mockups](../mockups.html)

- [ ] Prefactor first, in its own commit: separate the parts of the library's drag that the Queue can share from those about library sections, and let a press start without a hold. The library's drag tests pass unchanged. There is no second drag implementation.
- [ ] The menu button becomes the handle. Moving it past the existing slop starts a drag at once, with no hold. A shorter touch opens the menu. Touches on it never scroll the page or pull to refresh.
- [ ] The row lifts and follows the finger, a gap shows where it will land, and the page scrolls near the top and bottom, clear of the mini player and tabs.
- [ ] A drop makes one move in the listening store. A drop in place makes none. The result syncs to another device and works offline.
- [ ] If the queue changes during a drag, the rows follow it, and the drop is placed beside its neighbor as the spec says. If the dragged episode has left the queue, nothing moves.
- [ ] A touch the system cancels, or the app being hidden, puts the row back and saves nothing.
- [ ] A drag never opens or plays an episode, and an open menu closes when one starts. Reduced motion stops the sliding.
- [ ] Whole-app tests cover each of these with measured rows, as the library order tests do, including moves to both ends and a change from another device mid-drag.
- [ ] Tried in WebKit with touch, in both themes, with a queue longer than the screen.
