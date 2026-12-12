# 04: Save and resume books on the iPhone

**What to build:** Keep a separate place in each book, including while locked or disconnected. Resume the most recent unfinished book in one tap, find other started books in In Progress and replay finished books.

**Blocked by:** 03: Play books without disturbing podcasts

**Status:** ready-for-agent

**Spec stories:** 4, 10–13, 20, 25–28, 31–33. Ticket 06 syncs the durable listening changes to AWS.

- [ ] Swift durably records book ID, absolute recorded seconds, finished state and device change time every 60 seconds during playback. This works with JavaScript suspended and AWS unavailable.
- [ ] Save immediately on pause, completed seek, interruption, backgrounding, switch, disconnect and natural end. Preserve a deliberate rewind, including a seek to zero. Never replace a saved place with zero on mere load, or with a failed or superseded seek target.
- [ ] Keep pending listening changes through termination and relaunch. Recover the newest local place per book independently of episodes or other editions. Scope pending changes to the signed-in owner. Disconnect retains the place for reconnection.
- [ ] Opening a different book loads it paused at its saved place. Resume starts directly there. Switching back to a podcast preserves both positions. Use absolute recorded time so chapter support can be added independently.
- [ ] Continue listening shows the most recently changed unfinished book and never duplicates it in the grid. Hide the section when empty. Label started, unfinished books in In Progress alongside episodes. Show percentage and remaining recorded time at every speed, including on the cached shelf during an outage.
- [ ] Only a natural end finishes the book. Stop without advancing the podcast queue, remove it from unfinished lists and offer Replay. Replay clears finished state and starts at zero.
- [ ] Test checkpoint timing, immediate saves and cancellation in Swift. Rebuild the app over surviving fake device state and verify restart, rewind, disconnect, cached display, multiple books, completion, Replay and episode switching without a network.
