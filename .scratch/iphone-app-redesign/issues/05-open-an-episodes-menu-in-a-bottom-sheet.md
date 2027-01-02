# 05: Open an episode's menu in a bottom sheet

**What to build:** Touching and holding an episode, or using its menu button, brings up a sheet from the bottom that names the episode and puts the everyday actions first.

**Blocked by:** None (can start immediately)

**Status:** done

**Spec stories:** 10, 11, 16, 20, 24, 29, 30, 33

**Spec sections:** "Sheets, messages and Undo", "Episode menu", in the [spec](../spec.md), which decides behavior where it and a mockup differ. Read "How to read them" and "Where the app differs from the prototype" there too.

**Mockups to build to.** Try each state in the prototype before starting.

| State | Light | Dark |
| --- | --- | --- |
| [Episode menu](../mockups.html#menu) | [light](../screens/menu-light.png) | [dark](../screens/menu-dark.png) |

Build the one shared bottom sheet here, with the tiles and grouped rows later sheets reuse. This ticket rearranges the actions the menu has today. New actions are ticket 07. Other menus and dialogs move to the sheet in their own screens' tickets.

- [x] The sheet is modal, has a title or names its subject, keeps focus inside and returns focus to what opened it.
- [x] Close, Escape, a tap outside and pulling down all close it. A sheet taller than the screen scrolls, and then pulls down only from its top. The sheet can refuse to close while a confirmed action is being sent.
- [x] Choosing an action closes the sheet. The release that ends a long press never chooses the action under the finger.
- [x] The head shows the cover, title, show, length or time left, and Close.
- [x] Play next, Add to queue and Download are tiles. Mark played or Mark unplayed and Play from here, explained as "Then every later episode in order", form the first group. Play from here loses its filled style.
- [x] Remove ads or Retry ad removal ("Prepares an ad-free copy") and Play Original ("Publisher's stream, from the start") form the second group. An empty group is left out.
- [x] "View show notes" is gone from rows, whose titles open the episode. Existing actions keep their conditions and accessible names. An explanation is a description and doesn't change the name.
- [x] The sheet opens from a long press, the hidden menu button in each row and the visible button on the episode page.
- [x] A WebKit layout check covers the sheet on the smallest phone. The shared test helpers for choosing a menu action are updated.
- [x] Whole-app tests cover each way of opening and closing, focus, and each action. Existing tests may change how they reach a control, and what they prove isn't weakened.
- [x] The Ad-free marker test's expectations stay as they are. Only the steps that reach a screen may change.
- [x] Compared side by side with the mockups in WebKit at 390 × 844 and 320 × 568, in light and dark, with long titles. Nothing is cut off and the page doesn't scroll sideways.

## Comments

- The sheet is a dialog named by the episode's title. Long titles wrap in full so that nothing is cut off.
- "Pulls down only from its top" is read as only while the sheet's content is scrolled to its top.
- The Queue's handle menu keeps its pop-up and "View show notes" until its own ticket.
- No screen sends a confirmed action from a sheet yet, so refusing to close meanwhile is covered by a test of the sheet alone.
