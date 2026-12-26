# 10: Show the Library as covers

**What to build:** Podcasts in the Library are covers, three across, under their Favorites and category headings, and can still be held and dragged into any order or category.

**Blocked by:** 03 (One style of tab, filter and header button)

**Status:** done

**Spec stories:** 29–36, 60

**Spec sections:** "Library", in the [spec](../spec.md), which decides behavior where it and a mockup differ.

**Mockups to build to.** Open them before starting. The "Proposed" phones are the target.

| Screen | Light | Dark |
| --- | --- | --- |
| [Library](../mockups.html#library) | [light](../screens/library-light.png) | [dark](../screens/library-dark.png) |

The grid and its drag land together, as the present drag only understands a single column. First extend the shared drag to measure in both directions, with the Queue and the present list still working. Then change the layout.

- [x] Each section is a grid of three equal columns at every phone width, with square covers and names of up to two lines. The count of new episodes is on the cover.
- [x] A cover's accessible name has the podcast's name, author and new episodes.
- [x] Sections keep their order, counts and open or closed state. The chevron follows the count, and categories the Listener made keep their menu, with Rename and Delete. Favorites has no star.
- [x] The number of podcasts, Add and the menu are still at the top.
- [x] Holding a cover and dragging it works along a line, to another line, to the end, into another section, into an empty or closed one, and near the edges of the screen, where the page scrolls. A cancelled drag changes nothing.
- [x] Covers slide to make room, across and between lines, and not at all with reduced motion.
- [x] Favorites and categories still accept only what they did, and each drop saves what it did before.
- [x] The Queue's drag tests pass unedited. The Library's drag tests keep their rules, over a grid of measured cells.
- [x] The glass tab bar's rim effect still leaves podcasts out, and none blank under it in WebKit.
- [x] Audiobooks and In Progress are still lists.
- [x] The existing Ad-free tests, and the marker test from ticket 01 once it is in, pass unedited. If one fails, fix the change and not the test.
- [x] Compared side by side with the mockups in WebKit at 390 × 844 and 320 × 568, in light and dark, with long titles and the mini player showing. Nothing is cut off and the page doesn't scroll sideways.

## Comments

- The count on a cover is cream in both themes (`--count`), as mocked, as navy would be lost on dark covers.
- While a cover is dragged, the grid it left keeps its height. Otherwise the line it emptied closes, and the section aimed for jumps from under the finger.
