# 05: Put Library's title on the gear's line

**What to build:** In all three Library segments, the title and its buttons share the Settings gear's line, so the list starts higher. The gear scrolls away with the title, so it never covers a segment.

**Blocked by:** 04 (Show the connection only when it needs me), which adds the menu that has to fit beside the gear

**Status:** ready-for-agent

**Spec stories:** 49, 50, 51

[Spec](../spec.md) · [Interactive mockups](../mockups.html#05-title-row)

![The title row at the top, the screen scrolled with the gear gone, Podcasts with its buttons, and dark](../screens/05-title-row.png)

- [ ] In Podcasts, Audiobooks and In Progress, the title is on the gear's line. Add podcast and More actions keep clear of the gear and stay tappable at 320 px wide.
- [ ] In Library the gear scrolls away with the title and comes back at the top. At no scroll position does it cover a segment, a filter or a row.
- [ ] On every other screen the gear stays where it is now. Moving between Library, scrolled down, and another tab shows the gear in the right place at once.
- [ ] An open More actions menu is in front of the gear and the segments.
- [ ] Notices at the top keep their place beside the gear, with the title row after them.
- [ ] Pulling to refresh, returning to a place in the list, and opening and closing Now Playing work as before.
- [ ] The title is clear of the Dynamic Island and the status bar.
- [ ] Whole-app tests still open Settings from each Library segment. Check layout and scrolling in WebKit at 320, 375 and 393 px wide, in both themes, with and without a notice.
