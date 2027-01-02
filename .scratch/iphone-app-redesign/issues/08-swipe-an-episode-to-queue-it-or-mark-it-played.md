# 08: Swipe an episode to queue it or mark it played

**What to build:** Swiping an episode left on Latest, In Progress or a podcast's page uncovers Queue and Played.

**Blocked by:** 07 (Manage the queue and downloads from the episode menu)

**Status:** ready-for-agent

**Spec stories:** 25–28

**Spec sections:** "Swipe actions", in the [spec](../spec.md), which decides behavior where it and a mockup differ. Read "How to read them" and "Where the app differs from the prototype" there too.

**Mockups to build to.** Try each state in the prototype before starting.

| State | Light | Dark |
| --- | --- | --- |
| [Episode swiped](../mockups.html#swipe) | [light](../screens/swipe-light.png) | [dark](../screens/swipe-dark.png) |
| [Message with Undo](../mockups.html#undo) | [light](../screens/undo-light.png) | [dark](../screens/undo-dark.png) |

Extend the existing row swipe to uncover one or two actions and to serve several lists on one screen, such as Latest's day groups. Don't write a second one. Search results and Downloads pick it up in tickets 13 and 10.

- [ ] A left swipe uncovers Queue (Add to queue) or Unqueue, then Played or Unplayed. Each does exactly what the menu does, with the same message and Undo, and closes the row.
- [ ] The existing rules hold: left only, a second tap acts, one row open at a time across the screen, and a touch elsewhere only closes it.
- [ ] A hold and a swipe on the same row exclude each other. Scrolling and pulling to refresh still work from a row.
- [ ] Older episodes not yet kept and preview episodes have no swipe. Audiobook and Queue swipes work as before.
- [ ] Every swipe action is also in the row's menu.
- [ ] Rows over a backdrop have no opaque fill until they move. The leading action is filled with the accent.
- [ ] Whole-app tests cover each action in each state on each list, one open row across day groups, and one gesture at a time. Existing tests may change how they reach a control, and what they prove isn't weakened.
- [ ] The Ad-free marker test's expectations stay as they are. Only the steps that reach a screen may change.
- [ ] Compared side by side with the mockups in WebKit at 390 × 844 and 320 × 568, in light and dark, with long titles. Nothing is cut off and the page doesn't scroll sideways.
