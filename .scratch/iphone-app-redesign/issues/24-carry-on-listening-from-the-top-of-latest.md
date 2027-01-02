# 24: Carry on listening from the top of Latest

**What to build:** Latest opens with today's date, the number of new episodes and a row of cards for the episodes and audiobooks the Listener was in the middle of.

**Blocked by:** 03 (Give every screen the same tabs, chips, buttons and rows), 07 (Manage the queue and downloads from the episode menu)

**Status:** ready-for-agent

**Spec stories:** 35–41, 22

**Spec sections:** "Latest", in the [spec](../spec.md), which decides behavior where it and a mockup differ. Read "How to read them" and "Where the app differs from the prototype" there too.

**Mockups to build to.** Try each state in the prototype before starting.

| State | Light | Dark |
| --- | --- | --- |
| [Latest](../mockups.html#latest) | [light](../screens/latest-light.png) | [dark](../screens/latest-dark.png) |
| [In Progress in Library](../mockups.html#in-progress) | [open light](../mockups.html#in-progress-light) | [open dark](../mockups.html#in-progress) |

Share the source and order of In Progress with Library first. Many existing tests look for an episode on Latest by title, so give the shared test helpers a way to look inside the list.

- [ ] Under the title: the weekday and date in the Listener's locale, then "N new episodes" when any are new.
- [ ] Between the title and the filters, up to ten unfinished episodes and audiobooks sit in one sideways row, most recently listened to first, by the same rules as Library's In Progress.
- [ ] The item loaded in the player is left out. The shelf is absent when empty, loading or failed, and the filters don't affect it.
- [ ] A card shows cover, show or author, the Ad-free marker, the title on up to two lines, and a play control with a bar and the time left. With no known length it says how far in and has no bar.
- [ ] Only the play control plays, with the ring's accessible name and offline behavior. The rest opens the episode, or opens the book paused. Holding an episode card opens its menu.
- [ ] See all opens Library on In Progress.
- [ ] The shelf doesn't push the list down after scrolling has started. Show it with the list, or hold its space while it loads if it had items last time, remembering only that fact in the saved view.
- [ ] Filters, day groups and order don't change.
- [ ] Whole-app tests cover order across episodes and books, the loaded item left out, and empty and failed sources. Existing tests may change how they reach a control, and what they prove isn't weakened.
- [ ] The Ad-free marker test gains the same check for this new place. Its existing expectations stay as they are.
- [ ] Compared side by side with the mockups in WebKit at 390 × 844 and 320 × 568, in light and dark, with long titles. Nothing is cut off and the page doesn't scroll sideways.
