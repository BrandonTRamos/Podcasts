# 01: Return to your place in a list

**What to build:** A listener who opens show notes from far down a list comes back to the same place, with the same Latest filter. Every screen opened going forward, or from a tab, starts at its top.

**Blocked by:** None (can start immediately)

**Status:** done

**Spec stories:** 16, 17, 18, 19, 20

[Spec](../spec.md) · [Mockups](../mockups.html)

- [x] Reproduce the fault first, in WebKit with a list longer than the screen, and record what it did under Comments. The spec found it only by reading the code. If it behaves otherwise, correct the spec in this pull request.
- [x] Going forward to a screen, or tapping a tab, shows it from its top.
- [x] Going back returns to the offset the screen was left at. This covers show notes opened from Latest, In Progress, the Queue, Downloads, a podcast's page and a preview, and a podcast opened from the Library or Search.
- [x] Closing Now Playing returns to the offset of the screen under it. So does coming back to it through show notes opened from Now Playing.
- [x] The offset is applied once the list has rendered. A shorter list goes as far as it can. If the listener scrolls first, their scroll wins.
- [x] The Latest filter is kept on leaving Latest and coming back, until the app closes. Neither it nor any offset is stored on the phone, and signing out forgets both.
- [x] Screen transitions, pulling to refresh and dragging in the library work as before.
- [x] Whole-app tests cover each of these, with the page's offset stubbed. Checked again in WebKit, as jsdom has no layout.

## Comments

**The fault, in WebKit at 390 × 844, before any change.** Latest left at 338, 1832 and 6148 opened show notes at 0, and came back at 0 each time. The place was always lost, not sometimes: the screen coming in first shows "Loading" in one screen's height, so the browser cuts the offset to 0, and nothing puts it back. Show notes opened at their top only for the same reason. A screen that is tall at once kept the old offset: Library left at 300 opened the Queue at 300. Now Playing is one screen high, so closing it also led to 0. The spec now says so.

**After it**, in WebKit at 390 × 844 and 320 × 568, light and dark, and with reduced motion: every screen in the criteria comes back to the pixel, with the list already there in the first frame that shows it. Latest with a filter, shortened by another device meanwhile, comes back at its new foot.

**Found on the way**: closing Now Playing sometimes landed up to 11 px off, about one time in three. WebKit's scroll anchoring took the closing animation's scaling for the list moving. It is now off for as long as that animation runs (40 of 40 right).

**Choices where the spec leaves room**

- Tapping the tab already showing takes it to its top.
- Going from Now Playing to the Queue is going forward, so the Queue starts at its top even if it was the screen underneath.
- While a list loads, a finger moving on the screen, a key or a tap on the page ends the return, as well as a scroll. Otherwise the page could move under the listener.
- A podcast page's "Unplayed only" switch, and what a search of the feed found, are still forgotten on leaving the page, as before. With either in use, the offset comes back but the list under it is the whole one. Only the Latest filter was asked for.

**After review**

- A return to a list that is now shorter stayed waiting for the listener's first touch, so a row arriving later moved the page. It now ends once nothing on the screen is marked as loading (`Loading.tsx`, and Now Playing while it looks for chapters). A screen that fills in by stages still gets back to its place.
