# 32: Stop playback after a set time

**What to build:** A Sleep button in Now Playing sets a timer that pauses playback after 5 to 60 minutes, even with the phone locked.

**Blocked by:** 06 (Confirm actions with a message and undo slips)

**Status:** ready-for-agent

**Spec stories:** 146, 149–152

**Spec sections:** "Sleep timer", "Boundaries", in the [spec](../spec.md), which decides behavior where it and a mockup differ. Read "How to read them" and "Where the app differs from the prototype" there too.

**Mockups to build to.** Try each state in the prototype before starting.

| State | Light | Dark |
| --- | --- | --- |
| [Sleep timer](../mockups.html#sleep) | [light](../screens/sleep-light.png) | [dark](../screens/sleep-dark.png) |

This is the first of two tickets that change Swift and the bridge. Native code owns the timer in the shared player. That player's file is over the repository's size limit, so put the timer's rules in a type of their own. The fake native audio behind the whole-app tests gains the same behavior. The spec settled on this shape after the prototype's choices. This ticket builds the first kind:

```
SleepTimer = { kind: 'duration', endsAt }            // wall clock
           | { kind: 'chapterEnd', item, endsAtPosition }
           | { kind: 'itemEnd', item }
```

- [ ] Sleep joins the foot after Speed and opens a sheet with 5, 15, 30, 45 and 60 minutes, for episodes and audiobooks.
- [ ] The timer counts wall-clock time from when it is set, through pauses, interruptions and changes of episode. At zero it pauses and clears.
- [ ] If it ran out while paused or suspended, it clears without effect and never pauses later listening.
- [ ] Expiry is a pause by the Listener: the place is saved, the queue is kept, the playback log says the sleep timer paused, and an interruption ending later doesn't resume.
- [ ] One timer at a time. Setting another replaces it. Stopping and signing out clear it, and it doesn't outlive the app.
- [ ] The timer is part of the state a returning or new page reads. No events are sent in the background.
- [ ] The foot shows the minutes left, highlighted. The sheet shows the time left, marks the choice and offers Turn off timer. Setting it shows a message.
- [ ] Native tests cover expiry while playing, paused and interrupted, replacement and clearing.
- [ ] The repository's notes on the playback log and the bridge describe the timer.
- [ ] Whole-app tests cover the choices, what is sent, what shows, and the state after returning from the background. Existing tests may change how they reach a control, and what they prove isn't weakened.
- [ ] Compared side by side with the mockups in WebKit at 390 × 844 and 320 × 568, in light and dark, with long titles. Nothing is cut off and the page doesn't scroll sideways.
