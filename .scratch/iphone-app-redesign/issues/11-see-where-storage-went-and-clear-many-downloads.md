# 11: See where storage went and clear many downloads

**What to build:** A summary on Downloads shows how space is split. The Listener can clear every played episode's download at once, or select several and delete them together.

**Blocked by:** 03 (Give every screen the same tabs, chips, buttons and rows), 10 (Open downloads like any other episode)

**Status:** ready-for-agent

**Spec stories:** 103–105

**Spec sections:** "Downloads", "Shared look", in the [spec](../spec.md), which decides behavior where it and a mockup differ. Read "How to read them" and "Where the app differs from the prototype" there too.

**Mockups to build to.** Try each state in the prototype before starting.

| State | Light | Dark |
| --- | --- | --- |
| [Downloads](../mockups.html#downloads) | [light](../screens/downloads-light.png) | [dark](../screens/downloads-dark.png) |
| [Selecting downloads](../mockups.html#downloads-select) | [light](../screens/downloads-select-light.png) | [dark](../screens/downloads-select-dark.png) |
| [A confirmation](../mockups.html#confirm) | [open light](../mockups.html#confirm-light) | [open dark](../mockups.html#confirm) |

Use the blue and grey chart colors from the theme.

- [ ] The summary card shows the total as counted today, "on this iPhone", and a bar with a legend for Episodes, Audiobooks and Played. Unfinished downloads count with Episodes or Audiobooks so that the parts add up. Empty parts are left out and the legend carries the amounts for assistive technology.
- [ ] Played episodes move to a Played group between Audiobooks and Lost. Until its Listening state is known, an episode counts as unplayed.
- [ ] "Clear N played episodes" shows the space it frees and asks first. It never includes the loaded episode or audiobooks.
- [ ] Select appears when something has finished downloading. Rows get checkboxes, and playing, opening, swiping and pull to refresh are off.
- [ ] The card offers Select all and Delete with the count and size. Delete asks first.
- [ ] Done or leaving the screen ends selection. Items that vanish drop out of the selection.
- [ ] A WebKit layout check covers the selection controls on the smallest phone.
- [ ] Whole-app tests cover groups, totals, clearing played episodes, selection and cancelling each confirmation. Existing tests may change how they reach a control, and what they prove isn't weakened.
- [ ] The Ad-free marker test's expectations stay as they are. Only the steps that reach a screen may change.
- [ ] Compared side by side with the mockups in WebKit at 390 × 844 and 320 × 568, in light and dark, with long titles. Nothing is cut off and the page doesn't scroll sideways.
