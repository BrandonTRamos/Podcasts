# 20: Gather a podcast's options in one menu

**What to build:** One menu, always on a podcast's page, holds its category, refresh, Clear sequential playback and Unsubscribe. The category can also be changed from the header.

**Blocked by:** 19 (Give the podcast page and preview one header and toolbar)

**Status:** ready-for-agent

**Spec stories:** 69, 76, 77

**Spec sections:** "Podcast page", in the [spec](../spec.md), which decides behavior where it and a mockup differ. Read "How to read them" and "Where the app differs from the prototype" there too.

**Mockups to build to.** Try each state in the prototype before starting.

| State | Light | Dark |
| --- | --- | --- |
| [Podcast menu](../mockups.html#podcast-menu) | [light](../screens/podcast-menu-light.png) | [dark](../screens/podcast-menu-dark.png) |
| [Choose a category](../mockups.html#podcast-category) | [open light](../mockups.html#podcast-category-light) | [open dark](../mockups.html#podcast-category) |
| [A confirmation](../mockups.html#confirm) | [open light](../mockups.html#confirm-light) | [open dark](../mockups.html#confirm) |

Keep the state of a refresh or category change outside the sheet, so that closing it loses nothing. Mark all played and Play in order from the start are ticket 21.

- [ ] The top row holds Back, favorite and a menu that is always present. Show details and the separate sequence menu are gone.
- [ ] The menu is titled with the podcast and starts with Category, showing the current one.
- [ ] That row and a category button under the author open a list of categories, Other and New category, with the present saving and errors. A failure to save is still seen after the list closes.
- [ ] Refresh shows when the feed last refreshed, "Checked hourly", and the present busy state and errors. The sheet stays open to show them, and a refresh under way survives closing it.
- [ ] A failed last refresh also shows as a short line under the header that opens the menu.
- [ ] Clear sequential playback appears when there is a position, with its present confirmation.
- [ ] Unsubscribe sits apart in red, with the present confirmation, which can't be closed while it is being sent. Its failure is still shown.
- [ ] Both confirmations and the new category form use the shared sheet and keep their words and button order.
- [ ] Whole-app tests cover each option, refresh errors, a refresh across closing the sheet, and both ways to the category. Existing tests may change how they reach a control, and what they prove isn't weakened.
- [ ] The Ad-free marker test's expectations stay as they are. Only the steps that reach a screen may change.
- [ ] Compared side by side with the mockups in WebKit at 390 × 844 and 320 × 568, in light and dark, with long titles. Nothing is cut off and the page doesn't scroll sideways.
