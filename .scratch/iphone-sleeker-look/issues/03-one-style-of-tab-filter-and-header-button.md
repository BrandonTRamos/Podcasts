# 03: One style of tab, filter and header button

**What to build:** Tabs share one quiet track, filters are chips without outlines, and header buttons are plain icons, on every screen that has them.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

**Spec stories:** 56, 57, 59, 60

**Spec sections:** "Shared look", in the [spec](../spec.md), which decides behavior where it and a mockup differ.

**Mockups to build to.** Open them before starting. The "Proposed" phones are the target.

| Screen | Light | Dark |
| --- | --- | --- |
| [Library](../mockups.html#library) | [light](../screens/library-light.png) | [dark](../screens/library-dark.png) |
| [Latest](../mockups.html#latest) | [light](../screens/latest-light.png) | [dark](../screens/latest-dark.png) |
| [Podcast page](../mockups.html#podcast) | [light](../screens/podcast-light.png) | [dark](../screens/podcast-dark.png) |

Looks only: what tabs and filters are called and do doesn't change here. Latest's new filter names are ticket 04. The podcast page's Unplayed switch and search are ticket 07.

- [ ] Library, a podcast's page and the theme setting use one tab control: a track in the card color with the chosen tab raised. Roles, names, keyboard use and the sliding motion are kept.
- [ ] Latest, audiobooks, Search's genres and the sections of show notes use one chip. The chosen one has the card color and ink text, and keeps its pressed state. A row that doesn't fit scrolls sideways.
- [ ] No tab or filter is filled with the accent color any more. No theme color has changed.
- [ ] Header icons have no circles. Each has a target of at least 44 by 44 points and its present name.
- [ ] The Settings gear scrolls away with the title on every screen that has it, and never lies over a row. Notices keep clear of it.
- [ ] Screen titles are 32px bold in the system font.
- [ ] The shared values are in the theme file, and no screen has its own copy of a tab or chip.
- [ ] The tab bar at the foot has not changed.
- [ ] The app's present tests of tabs, filters and Settings pass.
- [ ] The existing Ad-free tests, and the marker test from ticket 01 once it is in, pass unedited. If one fails, fix the change and not the test.
- [ ] Compared side by side with the mockups in WebKit at 390 × 844 and 320 × 568, in light and dark, with long titles and the mini player showing. Nothing is cut off and the page doesn't scroll sideways.
