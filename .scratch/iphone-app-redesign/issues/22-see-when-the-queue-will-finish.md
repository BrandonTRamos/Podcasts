# 22: See when the queue will finish

**What to build:** The Queue counts only what is left of each episode at the Listener's speed, shows what is playing at its top, and says when each episode will start and when all will be done.

**Blocked by:** 03 (Give every screen the same tabs, chips, buttons and rows), 16 (Change playback settings from Settings)

**Status:** ready-for-agent

**Spec stories:** 91–96

**Spec sections:** "Queue", "Bars at the foot", in the [spec](../spec.md), which decides behavior where it and a mockup differ. Read "How to read them" and "Where the app differs from the prototype" there too.

**Mockups to build to.** Try each state in the prototype before starting.

| State | Light | Dark |
| --- | --- | --- |
| [Queue](../mockups.html#queue) | [light](../screens/queue-light.png) | [dark](../screens/queue-dark.png) |
| [Empty queue](../mockups.html#queue-empty) | [light](../screens/queue-empty-light.png) | [dark](../screens/queue-empty-dark.png) |

Share the play and pause control and the failure wording with the mini player. Download N, the queue menu and suggestions are ticket 23.

- [ ] Listening time is what is left of each episode divided by the podcast speed. Smart Speed and removed ads aren't estimated.
- [ ] Under the title: the count and total listening time, with "at 1.25×" when the speed isn't 1. The total needs every length, as now.
- [ ] Whenever something is loaded, a card shows its cover, state (Now playing, Paused, Playing in order or Caught up), listening time left, title, and play or pause. The rest opens Now Playing, and a failure shows as the mini player would show it.
- [ ] The mini player is hidden on the Queue and the space under the last row follows.
- [ ] With an ordinary episode loaded and every length known, the card has a bar with a part for each episode and "All done by" a clock time, and each row says "Starts at" a clock time.
- [ ] Clock times assume listening starts now, use the locale's clock, refresh each minute and on return to the app, and are left out beyond a day ahead.
- [ ] During Sequential playback the card says the queue waits. Then, and for an audiobook, a preview or an episode that will stop at its end, there is no bar and there are no clock times.
- [ ] Rows sit under "Up next" with a "Drag to reorder" hint. The list keeps its accessible name and the line under each title is unchanged, with the full length. The downloaded mark and start time go below it.
- [ ] The play button looks like the shared ring. Dragging, swiping, focus and announcements work as before.
- [ ] Whole-app tests cover totals and clock times with a fixed clock, unknown lengths and each playback mode. Existing tests may change how they reach a control, and what they prove isn't weakened.
- [ ] The Ad-free marker test's expectations stay as they are. Only the steps that reach a screen may change.
- [ ] Compared side by side with the mockups in WebKit at 390 × 844 and 320 × 568, in light and dark, with long titles. Nothing is cut off and the page doesn't scroll sideways.
