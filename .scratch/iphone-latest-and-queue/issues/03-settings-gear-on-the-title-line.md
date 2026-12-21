# 03: Put a Settings gear on the title's line

**What to build:** The Settings pill becomes a round gear. On Latest and the Queue the title moves up beside it, so the list starts higher.

**Blocked by:** None (can start immediately)

**Status:** done

**Spec stories:** 43, 44, 45

[Spec](../spec.md) · [Mockups](../mockups.html)

- [x] Every screen that had the pill has the gear instead, in the same place at the top right on each. It still floats, is still named Settings, says when Settings is the current screen, and has a touch target of at least 44 points.
- [x] On Latest and the Queue the title is on the gear's line. They never overlap, with "Latest episodes" at 320 points wide too.
- [x] Other screens keep their layout. A podcast's page keeps its own Settings button, and Now Playing still has none.
- [x] Offline, session and other notices above a screen's content don't run under the gear.
- [x] Opening and leaving Settings, and coming back from Now Playing, animate as before.
- [x] Whole-app tests still reach Settings by its name. Checked in WebKit at 390 × 844 and 320 × 568, in both themes, with a status bar inset.

## Comments

- **Notices.** They stay above the screen's content, so while one shows it has the gear's line and the title follows below it. On every screen with the tab bar they are now cards starting below the status bar, beside the gear, and the gap that followed them is gone. Now Playing's notices are as they were.
- **Gear size.** Drawn at 40 points, like Now Playing's round button, so other screens' top padding doesn't change. Its touch target is 46.
- **Checked in WebKit** on Linux at 390 × 844 (47-point inset) and 320 × 568 (20-point inset), light and dark: the five tabs online and offline, Settings, Now Playing and a podcast's page. The session, "Finding episodes…" and failed order notices were checked for layout only, with their markup put into the page. "Latest episodes" fits on one line at 320.
