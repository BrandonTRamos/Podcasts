# 12: Browse ranked top shows and genre tiles

**What to build:** Search opens on the top five shows, ranked, above a tile for each genre. Each chart has its own page, and Subscribe is a quiet +.

**Blocked by:** 01 (Go back to the screen I came from), 03 (Give every screen the same tabs, chips, buttons and rows)

**Status:** ready-for-agent

**Spec stories:** 63–66

**Spec sections:** "Search", "Navigation", in the [spec](../spec.md), which decides behavior where it and a mockup differ. Read "How to read them" and "Where the app differs from the prototype" there too.

**Mockups to build to.** Try each state in the prototype before starting.

| State | Light | Dark |
| --- | --- | --- |
| [Search](../mockups.html#search) | [light](../screens/search-light.png) | [dark](../screens/search-dark.png) |
| [A genre’s chart](../mockups.html#genre) | [light](../screens/genre-light.png) | [dark](../screens/genre-dark.png) |
| [All top shows](../mockups.html#search-all) | [open light](../mockups.html#search-all-light) | [open dark](../mockups.html#search-all) |

The field keeps searching the directory as now. Its new wording and local results are ticket 13. The preview's new look is ticket 19.

- [ ] "Top shows" lists the first five, ranked in the order received, and See all opens the full chart.
- [ ] Every one of the 19 genres has a tile, two across, with the app's name, a fixed color and a simple decorative motif in the prototype's style. Labels meet 4.5 to 1 and wrap to two lines. The tiles show even if the chart fails.
- [ ] A chart page is an entry in the history with Back, its title and the ranked list. Back from a page above it names the genre or "Top shows".
- [ ] Coming back to Search or a chart keeps the chart, the words and the results.
- [ ] Subscribe is a + named "Subscribe to" the title, in search results too. Subscribing, Subscribed and errors behave as now.
- [ ] Loading, empty and failure wording for charts is kept.
- [ ] The repository's notes on search describe the new browsing.
- [ ] Whole-app tests cover opening each kind of chart, returning to it, subscribing, and a failed chart. Existing tests may change how they reach a control, and what they prove isn't weakened.
- [ ] Compared side by side with the mockups in WebKit at 390 × 844 and 320 × 568, in light and dark, with long titles. Nothing is cut off and the page doesn't scroll sideways.
