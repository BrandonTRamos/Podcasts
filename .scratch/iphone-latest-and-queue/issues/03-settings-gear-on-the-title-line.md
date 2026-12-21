# 03: Put a Settings gear on the title's line

**What to build:** The Settings pill becomes a round gear. On Latest and the Queue the title moves up beside it, so the list starts higher.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

**Spec stories:** 43, 44, 45

[Spec](../spec.md) · [Mockups](../mockups.html)

- [ ] Every screen that had the pill has the gear instead, in the same place at the top right on each. It still floats, is still named Settings, says when Settings is the current screen, and has a touch target of at least 44 points.
- [ ] On Latest and the Queue the title is on the gear's line. They never overlap, with "Latest episodes" at 320 points wide too.
- [ ] Other screens keep their layout. A podcast's page keeps its own Settings button, and Now Playing still has none.
- [ ] Offline, session and other notices above a screen's content don't run under the gear.
- [ ] Opening and leaving Settings, and coming back from Now Playing, animate as before.
- [ ] Whole-app tests still reach Settings by its name. Checked in WebKit at 390 × 844 and 320 × 568, in both themes, with a status bar inset.
