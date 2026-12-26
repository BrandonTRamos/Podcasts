# 06: Calm the mini player and soften what passes under the bars

**What to build:** The mini player is a rounded, nearly opaque panel with a thin progress line, and rows fade softly as they pass under the bars. The glass tab bar is untouched.

**Blocked by:** None (can start immediately)

**Status:** done

**Spec stories:** 55, 57, 58, 61

**Spec sections:** "Bars at the foot", in the [spec](../spec.md), which decides behavior where it and a mockup differ.

**Mockups to build to.** Open them before starting. The "Proposed" phones are the target.

| Screen | Light | Dark |
| --- | --- | --- |
| [Latest](../mockups.html#latest) | [light](../screens/latest-light.png) | [dark](../screens/latest-dark.png) |
| [Library](../mockups.html#library) | [light](../screens/library-light.png) | [dark](../screens/library-dark.png) |

This replaces the liquid glass mini player on purpose. It also brings back a fade the owner had removed, in a lighter form they have seen in the mockups. So keep rows faintly visible through the tab bar.

- [x] The mini player matches the mockups. Its cover, text, buttons and names are unchanged, including "Playing in order" and the error states.
- [x] An accent line along its bottom shows the share heard, for episodes and audiobooks, and moves as they play. It isn't there when the length isn't known, and assistive technology skips it.
- [x] The tab bar's glass, lens, icons and size have not changed.
- [x] The fade is behind the bars and in front of the list, takes no taps, and covers neither Undo Skip nor an open menu's reachable actions.
- [x] The last row still scrolls clear of the bars, with and without the mini player.
- [x] With reduced transparency the fade and panel are solid. With reduced motion nothing new moves.
- [x] Rows don't blank or flicker under the tab bar in WebKit while scrolling.
- [x] The existing Ad-free tests, and the marker test from ticket 01 once it is in, pass unedited. If one fails, fix the change and not the test.
- [x] Compared side by side with the mockups in WebKit at 390 × 844 and 320 × 568, in light and dark, with long titles and the mini player showing. Nothing is cut off and the page doesn't scroll sideways.

## Comments

- Checked in Playwright's WebKit, over the fake iPhone services. It can't turn on reduced transparency, so the solid fade and panel were checked through forced colors, which shares their rules.
- The fade starts above the bars, so episode menus now scroll a little further clear of them.
- Rows under the bars were compared in still pictures at 10 scroll places on Latest and Library, taken at once and after settling. A real finger scroll is left to ticket 11.
