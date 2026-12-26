# 04: Group Latest by day

**What to build:** Latest lists episodes under Today, Yesterday, This week and Earlier, with quieter filters above.

**Blocked by:** 01 (Play every episode from the ring, on rows without boxes), 03 (One style of tab, filter and header button)

**Status:** done

**Spec stories:** 23–28

**Spec sections:** "Latest", in the [spec](../spec.md), which decides behavior where it and a mockup differ.

**Mockups to build to.** Open them before starting. The "Proposed" phones are the target.

| Screen | Light | Dark |
| --- | --- | --- |
| [Latest](../mockups.html#latest) | [light](../screens/latest-light.png) | [dark](../screens/latest-dark.png) |

- [x] The title is "Latest". The list is still named "Latest episodes" for assistive technology.
- [x] Groups are Today, Yesterday, This week (two to six days ago) and Earlier (older, or with no date), by calendar day in the Listener's time zone. A future date counts as Today. The order of episodes doesn't change.
- [x] Empty groups don't show, whichever filter is on.
- [x] Rows leave out the date under Today and Yesterday and keep it under the others. The Ad-free marker still ends that line, straight after the show or the date.
- [x] Group headings are above episode titles in the heading levels, and each names its own list.
- [x] Filters read All, Unplayed, Favorites and Under 30 min, and select what they did before.
- [x] Groups are right after midnight once the app returns to the foreground.
- [x] Coming back from show notes still returns to the same place and filter.
- [x] Whole-app tests cover the edges of a day, another time zone, no date, midnight and each filter.
- [x] The existing Ad-free tests, and the marker test from ticket 01 once it is in, pass unedited. If one fails, fix the change and not the test.
- [x] Compared side by side with the mockups in WebKit at 390 × 844 and 320 × 568, in light and dark, with long titles and the mini player showing. Nothing is cut off and the page doesn't scroll sideways.
