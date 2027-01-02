# 34: Check the sleep timer on the iPhone

**What to build:** Proof, on a real iPhone, that the sleep timer stops playback with the phone locked.

**Blocked by:** 33 (Stop playback at the end of a chapter or episode)

**Status:** ready-for-agent

**Spec stories:** 146–150, 152

**Spec sections:** "Testing Decisions", "Sleep timer", in the [spec](../spec.md), which decides behavior where it and a mockup differ. Read "How to read them" and "Where the app differs from the prototype" there too.

**Mockups to build to.** Try each state in the prototype before starting.

| State | Light | Dark |
| --- | --- | --- |
| [Sleep timer](../mockups.html#sleep) | [light](../screens/sleep-light.png) | [dark](../screens/sleep-dark.png) |

Follow the repository's phone checks notes and "Guiding the owner" in the issue tracker notes: one step per message, with the timed steps given together. Use the build from `main`. Ask for about two minutes locked at most. The longer durations are proven in native tests. Don't commit the playback log or show titles.

- [ ] The build's commit has ticket 33, and automated checks pass, before the owner is asked for anything.
- [ ] With an episode about a minute from its end and another queued, End of episode is set and the phone locked.
- [ ] Playback stops at the end and the next episode doesn't start.
- [ ] On unlocking, the finished episode is played, the next is loaded and paused, and the timer is off.
- [ ] The playback log's times agree with what was heard.
- [ ] Record the build, iOS version, how long the phone was locked, what was seen and what wasn't tried under Comments. Leave anything untried unticked. Faults found become tickets.
