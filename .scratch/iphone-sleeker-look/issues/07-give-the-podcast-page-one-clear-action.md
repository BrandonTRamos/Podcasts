# 07: Give the podcast page one clear action

**What to build:** A podcast's page has a larger cover, one solid Continue listening button, and filters and search that leave more room for episodes.

**Blocked by:** 02 (Open an episode's menu by touch and hold, and from its page), 03 (One style of tab, filter and header button)

**Status:** ready-for-agent

**Spec stories:** 37–40, 42–45

**Spec sections:** "Podcast page", in the [spec](../spec.md), which decides behavior where it and a mockup differ.

**Mockups to build to.** Open them before starting. The "Proposed" phones are the target.

| Screen | Light | Dark |
| --- | --- | --- |
| [Podcast page](../mockups.html#podcast) | [light](../screens/podcast-light.png) | [dark](../screens/podcast-dark.png) |

The backdrop behind the header is ticket 09. Until then the page is plain. Add's plus and check came with ticket 01.

- [ ] The header has a 112px cover, name, author and category, and Show details, which opens the same sheet with everything in it today.
- [ ] Continue listening is one solid button with the episode and time left; the timestamp if the length isn't known; or "New episode" for a new release. It shows when it did before.
- [ ] The top row has back, favorite, the menu and Settings. The menu keeps the name Sequence options and holds Clear sequential playback, with its confirmation. It shows only when there is a Sequential playback position.
- [ ] A failure to load the order still shows its message and Retry below the button.
- [ ] All and Unplayed chips replace the switch and filter both tabs.
- [ ] Search is an icon on Episodes. It opens the field in the chips' place with the cursor in it. Closing it clears the words. It stays open while it has any, including on coming back to the page.
- [ ] Searching the whole feed for older episodes, and adding what it finds, works as before.
- [ ] Whole-app tests cover search opening, clearing and staying open, the filter on both tabs, and the menu with and without a saved position. Present sequence tests change only in how they reach a control.
- [ ] The existing Ad-free tests, and the marker test from ticket 01 once it is in, pass unedited. If one fails, fix the change and not the test.
- [ ] Compared side by side with the mockups in WebKit at 390 × 844 and 320 × 568, in light and dark, with long titles and the mini player showing. Nothing is cut off and the page doesn't scroll sideways.
