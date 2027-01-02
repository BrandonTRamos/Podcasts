# 26: Add anything to Library from one button

**What to build:** One Add button in Library opens a sheet for finding a podcast, adding a feed URL, importing an OPML file and making a category.

**Blocked by:** 25 (Show what is inside each Library category)

**Status:** ready-for-agent

**Spec stories:** 52

**Spec sections:** "Library", in the [spec](../spec.md), which decides behavior where it and a mockup differ. Read "How to read them" and "Where the app differs from the prototype" there too.

**Mockups to build to.** Try each state in the prototype before starting.

| State | Light | Dark |
| --- | --- | --- |
| [Add to Library](../mockups.html#library-add) | [light](../screens/library-add-light.png) | [dark](../screens/library-add-dark.png) |
| [Add by feed URL](../mockups.html#library-feed) | [open light](../mockups.html#library-feed-light) | [open dark](../mockups.html#library-feed) |

iOS shows the keyboard only for a focus made during the tap, and opens a file picker only from one.

- [ ] Add opens a sheet with Find a podcast, Add by feed URL, Import OPML file and New category. The separate Library menu is gone.
- [ ] Find a podcast opens Search with the field focused.
- [ ] Add by feed URL opens the existing form in the shared sheet, with its messages and errors.
- [ ] Import OPML file opens the file picker, and the import's busy state and results show on Library as now.
- [ ] New category and Import keep their present disabled conditions.
- [ ] Whole-app tests cover each of the four choices. Existing tests may change how they reach a control, and what they prove isn't weakened.
- [ ] Compared side by side with the mockups in WebKit at 390 × 844 and 320 × 568, in light and dark, with long titles. Nothing is cut off and the page doesn't scroll sideways.
