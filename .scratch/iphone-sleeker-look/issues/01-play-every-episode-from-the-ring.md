# 01: Play every episode from the ring, on rows without boxes

**What to build:** Episodes on Latest, In Progress, a podcast's page and a podcast preview sit on the page, separated by thin lines, and play from the ring audiobooks already use. The Ad-free marker is exactly where and as it was.

**Blocked by:** None (can start immediately)

**Status:** done

**Spec stories:** 1–16, 41, 60

**Spec sections:** "Shared look" (rows, type), "Ad-free marker: must not change", "Episode rows", in the [spec](../spec.md), which decides behavior where it and a mockup differ.

**Mockups to build to.** Open them before starting. The "Proposed" phones are the target.

| Screen | Light | Dark |
| --- | --- | --- |
| [Every row state](../mockups.html#states) | [light](../screens/states-light.png) | [dark](../screens/states-dark.png) |
| [Latest](../mockups.html#latest) | [light](../screens/latest-light.png) | [dark](../screens/latest-dark.png) |
| [Podcast page](../mockups.html#podcast) | [light](../screens/podcast-light.png) | [dark](../screens/podcast-dark.png) |

Start by making the audiobook's ring one shared piece, with audiobooks unchanged. Then move episodes onto it. The menu button stays visible in the row until ticket 02. Latest's groups, title and filters are ticket 04, and the rest of the podcast page is ticket 07.

- [x] Rows on all four screens have no card. A thin line separates them, starting where the text starts, with none above the first.
- [x] Top to bottom, a row has the show (where shows mix) and date, then the Ad-free marker on that same line; the title; then the length or time left, with Played and Queued as words. New is a dot and Downloaded a check, each with its word as hidden text.
- [x] The marker keeps its three wordings, hidden explanation, accent color, size and weight. On a line that is too long it moves whole to the next line. It is never shortened or hidden.
- [x] A new whole-app test checks the marker on Latest, In Progress, a podcast's page, the Queue, Downloads and the episode's page: right after the show, date or length it follows now, in the same line, with its explanation, and with a very long show name. It holds whether or not the row shows a date, as ticket 04 drops some.
- [x] The ring does all the pill did: plays from the saved place, dequeues, pauses, and is disabled offline without a download. Its accessible name is the pill's.
- [x] The arc shows the share heard. It is empty for an episode not started, played or of unknown length. A played episode plays again from its ring.
- [x] A running or failed download and "Not available offline" show on their own lines, as in the row mockup.
- [x] On a podcast's page, Add is a plus that becomes an accent check, left of the ring, with its present name and pressed state.
- [x] Tapping the rest of a row still opens show notes, and audiobook rows look and work as before.
- [x] Whole-app tests cover each state in the row mockup and each form of the length. No behavior check in the present row tests is weakened.
- [x] The existing Ad-free tests pass unedited. If one fails, fix the change and not the test.
- [x] Compared side by side with the mockups in WebKit at 390 × 844 and 320 × 568, in light and dark, with long titles and the mini player showing. Nothing is cut off and the page doesn't scroll sideways.

## Comments

- **The ring's color and thickness are the audiobook's**, not the mockup's slightly thinner, darker track. The spec asks for one ring, and for audiobook rows to look as before.
- **Until ticket 02**, the menu button is at the end of the line with the length, and its panel is placed by the row.
- **A running download in a row has Cancel download**, as in the row mockup. It wasn't there before.
- **"More from the feed"** on a podcast's page has the same plus and line order. Its episodes have no ring until added, so its plus keeps the ring's column free.
