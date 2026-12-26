# 05: Take the boxes off the Queue, Downloads and Search

**What to build:** The Queue, Downloads and search results match the new episode rows, and work as they did.

**Blocked by:** 01 (Play every episode from the ring, on rows without boxes), 03 (One style of tab, filter and header button)

**Status:** ready-for-agent

**Spec stories:** 1–5, 7, 14, 56, 60

**Spec sections:** "Shared look" (rows), "Queue, Downloads and Search", "Ad-free marker: must not change", in the [spec](../spec.md), which decides behavior where it and a mockup differ.

**Mockups to build to.** Open them before starting. The "Proposed" phones are the target.

| Screen | Light | Dark |
| --- | --- | --- |
| [Queue](../mockups.html#queue) | [light](../screens/queue-light.png) | [dark](../screens/queue-dark.png) |

The Queue is the one list of episodes without a ring: its cover is the play button and its handle stays at the right. Downloads and Search have no mockup, so use the same lines, type and spacing.

- [ ] Rows on all three screens have no card, and thin lines between them.
- [ ] The Ad-free marker keeps its place at the end of the Queue's and Downloads' line under the title, whole when that line wraps.
- [ ] A lifted row and one swiped aside are opaque, so nothing shows through them.
- [ ] Dragging, swiping to Remove, the handle's menu, the total and playing from the cover work as before. The Queue's present tests pass unedited.
- [ ] On Downloads the title still plays, and the "i", sizes, progress and buttons are all still there, for episodes and audiobooks.
- [ ] Search results still open, subscribe and report failures as before.
- [ ] The existing Ad-free tests, and the marker test from ticket 01 once it is in, pass unedited. If one fails, fix the change and not the test.
- [ ] Compared side by side with the mockups in WebKit at 390 × 844 and 320 × 568, in light and dark, with long titles and the mini player showing. Nothing is cut off and the page doesn't scroll sideways.
