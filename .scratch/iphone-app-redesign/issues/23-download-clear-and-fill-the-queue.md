# 23: Download, clear and fill the queue

**What to build:** The Listener can download or clear the whole queue, move an episode to the top in one action, and add suggested episodes from Favorites.

**Blocked by:** 08 (Swipe an episode to queue it or mark it played), 22 (See when the queue will finish)

**Status:** ready-for-agent

**Spec stories:** 97–101, 22

**Spec sections:** "Queue", "Swipe actions", "Boundaries", in the [spec](../spec.md), which decides behavior where it and a mockup differ. Read "How to read them" and "Where the app differs from the prototype" there too.

**Mockups to build to.** Try each state in the prototype before starting.

| State | Light | Dark |
| --- | --- | --- |
| [Queue](../mockups.html#queue) | [light](../screens/queue-light.png) | [dark](../screens/queue-dark.png) |
| [Queued episode swiped](../mockups.html#queue-swipe) | [light](../screens/queue-swipe-light.png) | [dark](../screens/queue-swipe-dark.png) |
| [Empty queue](../mockups.html#queue-empty) | [light](../screens/queue-empty-light.png) | [dark](../screens/queue-empty-dark.png) |
| [The Queue's menu](../mockups.html#queue-menu) | [open light](../mockups.html#queue-menu-light) | [open dark](../mockups.html#queue-menu) |

Clearing many episodes goes through the listening store's bulk changes. Share them with ticket 21, whichever lands first.

- [ ] "Download N" starts every queued episode with no download or a failed or lost one. It sits in the card, or above the list without one, then reads "Downloading…" and "All downloaded", and is hidden offline. Rows show a download under way.
- [ ] A queue menu beside the title offers Download all and Clear queue.
- [ ] Clearing confirms the count, removes only the episodes counted, sends the changes a few at a time, and offers one Undo that restores their order.
- [ ] A swipe uncovers Top and Remove. The handle's menu opens in the shared sheet, gains Move to top and keeps everything else.
- [ ] "Suggested from Favorites" lists up to three of the latest episodes from favorite podcasts, newest first, neither played, started, queued nor loaded. The + adds one to the end. The section is absent with none.
- [ ] Suggestions show the Ad-free marker at the end of their line of show and details.
- [ ] An empty queue says that episodes can be added by swiping or from their menu.
- [ ] Whole-app tests cover bulk download, clearing and undoing, moving to the top both ways, and which episodes are suggested. Existing tests may change how they reach a control, and what they prove isn't weakened.
- [ ] The Ad-free marker test gains the same check for this new place. Its existing expectations stay as they are.
- [ ] Compared side by side with the mockups in WebKit at 390 × 844 and 320 × 568, in light and dark, with long titles. Nothing is cut off and the page doesn't scroll sideways.
