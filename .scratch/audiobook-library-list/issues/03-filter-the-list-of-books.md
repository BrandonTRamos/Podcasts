# 03: Filter the list of books

**What to build:** Four filters over the list of books, All, Not started, Downloaded and Finished, narrow it to the ones I want.

**Blocked by:** 01 (One list of books, with a ring that plays)

**Status:** done

**Spec stories:** 16, 17, 18, 19, 20, 21, 51

[Spec](../spec.md) · [Interactive mockups](../mockups.html#03-filters)

![Not started, Finished with the filters scrolled sideways, an empty filter, and dark](../screens/03-filters.png)

The menu, the count and the gear's place belong to tickets 04 and 05.

- [x] One filter is on at a time, All at first. They are toggle buttons in a named group, as the quick filters over Latest are.
- [x] Not started shows supported books with no listening state. Downloaded shows books with a complete, current copy on this iPhone. Finished shows finished books. Unsupported recordings show only under All.
- [x] Each filter keeps the list's order and stays current as books are played, finished or downloaded.
- [x] An empty filter says "No books left to start.", "No downloaded books." or "No finished books."
- [x] The choice outlasts a visit to another segment or tab. A fresh launch starts at All.
- [x] There are no filters when there are no books, and none in In Progress.
- [x] The selected filter has the softer fill in the picture, not Latest's navy, and is readable in both themes.
- [x] At 320 px wide the row scrolls sideways, so that Finished can be reached. The page itself doesn't scroll sideways.
- [x] Whole-app tests cover each filter, each empty message, a book leaving a filter, and the choice being kept.
