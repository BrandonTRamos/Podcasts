# 06: Swipe to remove from the queue

**What to build:** Swiping a queued episode left uncovers Remove. Tapping that takes the episode off the queue.

**Blocked by:** 05 (Drag to reorder the queue), as the two gestures share a row and must not compete

**Status:** ready-for-agent

**Spec stories:** 28, 29, 30, 36, 42

[Spec](../spec.md) · [Mockups](../mockups.html)

- [ ] A leftward, mostly horizontal movement on a row, other than on its handle, uncovers Remove. Letting go past half its width leaves it open, and otherwise it closes. A swipe right on a closed row does nothing.
- [ ] Only a tap on Remove removes, however long the swipe. The removal saves and syncs as the menu's does, and focus moves as it does there.
- [ ] One row is open at a time. A tap elsewhere, a scroll, a drag, a queue change or leaving the screen closes it. That tap does nothing else.
- [ ] A swipe never opens or plays the episode, scrolls the page or pulls to refresh. A mostly vertical movement scrolls as usual. A cancelled touch closes the row.
- [ ] Until uncovered, Remove can't be reached by the keyboard or VoiceOver, which have it in the menu. Reduced motion stops the sliding.
- [ ] Remove is legible in both themes, and named for its episode.
- [ ] Whole-app tests cover each of these. Tried in WebKit with touch, in both themes.
