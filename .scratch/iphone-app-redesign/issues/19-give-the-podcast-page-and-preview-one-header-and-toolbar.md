# 19: Give the podcast page and preview one header and toolbar

**What to build:** A podcast's page shows its description inline, offers Play latest when there is no Sequential playback, and puts tabs, filter and search on one line. A podcast preview takes the same look.

**Blocked by:** 17 (Act on an episode from its page)

**Status:** ready-for-agent

**Spec stories:** 67, 68, 70–75

**Spec sections:** "Podcast page", "Search", in the [spec](../spec.md), which decides behavior where it and a mockup differ. Read "How to read them" and "Where the app differs from the prototype" there too.

**Mockups to build to.** Try each state in the prototype before starting.

| State | Light | Dark |
| --- | --- | --- |
| [Podcast page](../mockups.html#podcast) | [light](../screens/podcast-light.png) | [dark](../screens/podcast-dark.png) |
| [Play latest, Unplayed on](../mockups.html#podcast-latest) | [light](../screens/podcast-latest-light.png) | [dark](../screens/podcast-latest-dark.png) |
| [Searching episodes](../mockups.html#podcast-search) | [light](../screens/podcast-search-light.png) | [dark](../screens/podcast-search-dark.png) |
| [Podcast preview](../mockups.html#preview) | [light](../screens/preview-light.png) | [dark](../screens/preview-dark.png) |

Show details stays reachable until ticket 20 replaces it, and the category stays plain text until then.

- [ ] The description sits under the header through the existing sanitising, collapsed to about two lines with More and Less.
- [ ] Continue listening keeps its rules and words and adds a bar for the share heard when the length is known.
- [ ] Play latest takes its place when there is no Sequential playback position and the newest stored episode is unplayed. It reads Play latest, Resume latest or Pause, with the length or time left, and acts as that episode's ring.
- [ ] Play latest's accessible name includes the title. It waits for Listening state, is disabled when the episode can't play offline, and doesn't appear while a saved position's order is still loading.
- [ ] One toolbar holds Episodes, Recently Added, an Unplayed toggle and, on Episodes, search. The toggle is named "Unplayed", shows that word while on and applies to both tabs.
- [ ] Search opens in the toolbar's place. Closing, keeping words and searching older episodes work as now.
- [ ] Add is a bookmark, filled when added, on older episodes too, with its present name and pressed state.
- [ ] The row holding the Sequential playback position says "Sequential playback" after its date and before the Ad-free marker.
- [ ] The preview takes the same backdrop, header and description, with Subscribe as its main button. Its limits as a preview don't change and no genre shows.
- [ ] A WebKit layout check covers the toolbar on the smallest phone.
- [ ] Whole-app tests cover Play latest against Continue listening in each state, the toolbar on both tabs, and the marked row. Existing tests may change how they reach a control, and what they prove isn't weakened.
- [ ] The Ad-free marker test's expectations stay as they are. Only the steps that reach a screen may change.
- [ ] Compared side by side with the mockups in WebKit at 390 × 844 and 320 × 568, in light and dark, with long titles. Nothing is cut off and the page doesn't scroll sideways.
