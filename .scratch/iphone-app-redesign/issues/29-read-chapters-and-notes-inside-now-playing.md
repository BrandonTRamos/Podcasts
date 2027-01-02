# 29: Read chapters and notes inside Now Playing

**What to build:** Chapters and show notes open inside Now Playing above the playback controls. Audiobooks get their chapters and details the same way.

**Blocked by:** 18 (See an episode's chapters before playing), 27 (Redesign Now Playing and pull it down to close)

**Status:** ready-for-agent

**Spec stories:** 122–125, 132, 133, 137, 138

**Spec sections:** "Panels inside Now Playing", "Now Playing", in the [spec](../spec.md), which decides behavior where it and a mockup differ. Read "How to read them" and "Where the app differs from the prototype" there too.

**Mockups to build to.** Try each state in the prototype before starting.

| State | Light | Dark |
| --- | --- | --- |
| [Chapters panel](../mockups.html#panel-chapters) | [light](../screens/panel-chapters-light.png) | [dark](../screens/panel-chapters-dark.png) |
| [Notes panel](../mockups.html#panel-notes) | [light](../screens/panel-notes-light.png) | [dark](../screens/panel-notes-dark.png) |
| [Book details panel](../mockups.html#book-details) | [light](../screens/book-details-light.png) | [dark](../screens/book-details-dark.png) |
| [Audiobook playing](../mockups.html#book) | [light](../screens/book-light.png) | [dark](../screens/book-dark.png) |

Build the panel frame and the rule for the foot here, so that tickets 30 and 31 only add a panel. Until 30, the foot's Queue button still opens the Queue tab.

- [ ] A panel replaces the cover and titles. Its head has a small cover, the title, the current chapter or show, and Close. Tapping the head also returns. Tabs on a segmented track switch panels.
- [ ] Only the body scrolls. The seek bar, times and smaller controls stay below. In landscape or with very large text the panel may fill the screen with only play and pause.
- [ ] Opening moves focus to the panel and closing returns it. The open panel isn't saved across launches, and the output picker hides while one is open.
- [ ] The foot holds at most five: Speed, Sleep once it exists, the first two available of Transcript, Chapters and Notes, then Queue. An audiobook has Speed, Sleep, Chapters when it has them, and Details.
- [ ] When another episode starts, the same panel shows for it. If it lacks that panel, Queue shows, or Details for an audiobook. Until 30 the panel closes. A playback failure closes the panel to show the error.
- [ ] Chapters, opened from the foot or the chapter title, uses the shared list, opens at the current chapter and stays open after a choice. Audiobook chapters keep exact lengths. The chapter dialog is gone.
- [ ] Notes shows the sanitised notes with working timestamps and links and the present loading, empty and failure words. A preview episode uses its own notes.
- [ ] Details shows everything the book details dialog shows, with the same download actions, under a larger cover. Unsupported books in Library still open the dialog, in the shared sheet's look.
- [ ] WebKit layout checks cover five foot buttons and an open panel on the smallest phone, and the output picker hiding.
- [ ] Whole-app tests cover which panels and foot buttons show, carrying a panel across episodes, focus, and failure. Existing tests may change how they reach a control, and what they prove isn't weakened.
- [ ] Compared side by side with the mockups in WebKit at 390 × 844 and 320 × 568, in light and dark, with long titles. Nothing is cut off and the page doesn't scroll sideways.
