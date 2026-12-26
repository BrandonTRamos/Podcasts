# 03: One style of tab, filter and header button

**What to build:** Tabs share one quiet track, filters are chips without outlines, and header buttons are plain icons, on every screen that has them.

**Blocked by:** None (can start immediately)

**Status:** done

**Spec stories:** 56, 57, 59, 60

**Spec sections:** "Shared look", in the [spec](../spec.md), which decides behavior where it and a mockup differ.

**Mockups to build to.** Open them before starting. The "Proposed" phones are the target.

| Screen | Light | Dark |
| --- | --- | --- |
| [Library](../mockups.html#library) | [light](../screens/library-light.png) | [dark](../screens/library-dark.png) |
| [Latest](../mockups.html#latest) | [light](../screens/latest-light.png) | [dark](../screens/latest-dark.png) |
| [Podcast page](../mockups.html#podcast) | [light](../screens/podcast-light.png) | [dark](../screens/podcast-dark.png) |

Looks only: what tabs and filters are called and do doesn't change here. Latest's new filter names are ticket 04. The podcast page's Unplayed switch and search are ticket 07.

- [x] Library, a podcast's page and the theme setting use one tab control: a track in the card color with the chosen tab raised. Roles, names, keyboard use and the sliding motion are kept.
- [x] Latest, audiobooks, Search's genres and the sections of show notes use one chip. The chosen one has the card color and ink text, and keeps its pressed state. A row that doesn't fit scrolls sideways.
- [x] No tab or filter is filled with the accent color any more. No theme color has changed.
- [x] Header icons have no circles. Each has a target of at least 44 by 44 points and its present name.
- [x] The Settings gear scrolls away with the title on every screen that has it, and never lies over a row. Notices keep clear of it.
- [x] Screen titles are 32px bold in the system font.
- [x] The shared values are in the theme file, and no screen has its own copy of a tab or chip.
- [x] The tab bar at the foot has not changed.
- [x] The app's present tests of tabs, filters and Settings pass.
- [x] The existing Ad-free tests, and the marker test from ticket 01 once it is in, pass unedited. If one fails, fix the change and not the test.
- [x] Compared side by side with the mockups in WebKit at 390 × 844 and 320 × 568, in light and dark, with long titles and the mini player showing. Nothing is cut off and the page doesn't scroll sideways.

## Comments

- Tabs are the `.segmented` class (`ViewTabs`, and the theme's radios). Chips are `FilterChips`. Shared values are in `theme.css`: `--inset` is how far text and controls stand in from `--gutter`, 20px in all, and is what rows without a card should use. A podcast's page sets `--gutter` to 20px and `--inset` to 0.
- In Settings the tabs lie on a card, so their track there is `--track-on-card`, as a card-colored one couldn't be seen.
- Every screen's title or way back now shares the gear's row, as nothing else would be on it once the gear scrolls. Ticket 02's menu goes in that `nav`, left of the gear.
- Now Playing's Close and Show notes lost their circles too. The choices of how far a skip moves lost their accent fill.
