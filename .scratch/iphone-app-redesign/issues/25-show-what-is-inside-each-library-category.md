# 25: Show what is inside each Library category

**What to build:** Favorites are always in view, each closed category shows its first covers and how many episodes are new, and an Edit mode renames and deletes categories.

**Blocked by:** 03 (Give every screen the same tabs, chips, buttons and rows), 07 (Manage the queue and downloads from the episode menu)

**Status:** ready-for-agent

**Spec stories:** 47–51, 53–55

**Spec sections:** "Library", in the [spec](../spec.md), which decides behavior where it and a mockup differ. Read "How to read them" and "Where the app differs from the prototype" there too.

**Mockups to build to.** Try each state in the prototype before starting.

| State | Light | Dark |
| --- | --- | --- |
| [Library](../mockups.html#library) | [light](../screens/library-light.png) | [dark](../screens/library-dark.png) |
| [A category open](../mockups.html#library-open) | [light](../screens/library-open-light.png) | [dark](../screens/library-open-dark.png) |
| [Editing categories](../mockups.html#library-edit) | [light](../screens/library-edit-light.png) | [dark](../screens/library-edit-dark.png) |
| [Audiobooks](../mockups.html#audiobooks) | [light](../screens/audiobooks-light.png) | [dark](../screens/audiobooks-dark.png) |
| [In Progress in Library](../mockups.html#in-progress) | [open light](../mockups.html#in-progress-light) | [open dark](../mockups.html#in-progress) |

Library's main component is close to the repository's file size limit. Move its dialogs and import out first. The Add sheet is ticket 26.

- [ ] In Progress shows its count when above zero. Its accessible name stays "In Progress", with the count as its description. The line under the title gives the count for the view shown.
- [ ] Favorites is a heading with its count over an always-open grid.
- [ ] Under a Categories heading with Edit, each category and Other is a row: a mosaic of its first four covers, its name, its number of podcasts, "N new" and a chevron. Tapping opens the grid in place.
- [ ] Order, open state and empty wording stay. The accessible name adds the new count. With no categories, podcasts stay one grid with no heading.
- [ ] Dragging is unchanged, including dropping on a closed category and holding over it to open it. The whole row is the drop target.
- [ ] Edit closes all categories and shows rename and delete on each one the Listener made, then New category. Other is hidden and dragging is off. Done, leaving the view or deleting the last category ends it.
- [ ] The category form and the delete confirmation use the shared sheet with their present rules and errors.
- [ ] Names under covers may take two lines. Audiobooks keeps its list, filters, notice and connection menu, which opens in the shared sheet. In Progress keeps its groups.
- [ ] Whole-app tests cover category names and counts, Edit and each way it ends, and the existing drags. Existing tests may change how they reach a control, and what they prove isn't weakened.
- [ ] The Ad-free marker test's expectations stay as they are. Only the steps that reach a screen may change.
- [ ] Compared side by side with the mockups in WebKit at 390 × 844 and 320 × 568, in light and dark, with long titles. Nothing is cut off and the page doesn't scroll sideways.
