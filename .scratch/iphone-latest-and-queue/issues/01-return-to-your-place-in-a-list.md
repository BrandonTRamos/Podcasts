# 01: Return to your place in a list

**What to build:** A listener who opens show notes from far down a list comes back to the same place, with the same Latest filter. Every screen opened going forward, or from a tab, starts at its top.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

**Spec stories:** 16, 17, 18, 19, 20

[Spec](../spec.md) · [Mockups](../mockups.html)

- [ ] Reproduce the fault first, in WebKit with a list longer than the screen, and record what it did under Comments. The spec found it only by reading the code. If it behaves otherwise, correct the spec in this pull request.
- [ ] Going forward to a screen, or tapping a tab, shows it from its top.
- [ ] Going back returns to the offset the screen was left at. This covers show notes opened from Latest, In Progress, the Queue, Downloads, a podcast's page and a preview, and a podcast opened from the Library or Search.
- [ ] Closing Now Playing returns to the offset of the screen under it. So does coming back to it through show notes opened from Now Playing.
- [ ] The offset is applied once the list has rendered. A shorter list goes as far as it can. If the listener scrolls first, their scroll wins.
- [ ] The Latest filter is kept on leaving Latest and coming back, until the app closes. Neither it nor any offset is stored on the phone, and signing out forgets both.
- [ ] Screen transitions, pulling to refresh and dragging in the library work as before.
- [ ] Whole-app tests cover each of these, with the page's offset stubbed. Checked again in WebKit, as jsdom has no layout.
