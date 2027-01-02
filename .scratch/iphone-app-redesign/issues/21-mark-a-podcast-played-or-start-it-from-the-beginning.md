# 21: Mark a podcast played or start it from the beginning

**What to build:** From a podcast's menu the Listener can mark all its episodes played, with Undo, or start Sequential playback from its first episode.

**Blocked by:** 20 (Gather a podcast's options in one menu)

**Status:** ready-for-agent

**Spec stories:** 78, 79

**Spec sections:** "Podcast page", "Boundaries", in the [spec](../spec.md), which decides behavior where it and a mockup differ. Read "How to read them" and "Where the app differs from the prototype" there too.

**Mockups to build to.** Try each state in the prototype before starting.

| State | Light | Dark |
| --- | --- | --- |
| [Podcast menu](../mockups.html#podcast-menu) | [light](../screens/podcast-menu-light.png) | [dark](../screens/podcast-menu-dark.png) |
| [A confirmation](../mockups.html#confirm) | [open light](../mockups.html#confirm-light) | [open dark](../mockups.html#confirm) |

Marking many episodes goes through bulk changes in the listening store. Share them with ticket 23, whichever lands first. Let the Episode order be assembled without a starting episode.

- [ ] Mark all played is offered only once Listening state has loaded. It asks first, saying how many episodes.
- [ ] It marks every unplayed stored episode of the podcast except the one loaded. Queue places and the Sequential playback position are untouched.
- [ ] Bulk changes show at once, are kept on the device at once so that none is lost offline or if the app closes, and are sent a few at a time.
- [ ] One Undo takes back the whole batch, leaving alone any episode changed since.
- [ ] With no Sequential playback position, "Play in order from the start" does what Play from here does on the first episode of the full Episode order, including episodes older than the Library stores. An archived first episode is kept as any other reached in order.
- [ ] It shows the same waiting, failure and Retry, and is given up in the same cases. Offline it uses the saved order or reports the same failure.
- [ ] No backend or native change.
- [ ] Whole-app tests cover the batch and its Undo, the limit on changes in flight, and starting from an archived first episode online, offline and after a failure. Existing tests may change how they reach a control, and what they prove isn't weakened.
- [ ] The Ad-free marker test's expectations stay as they are. Only the steps that reach a screen may change.
- [ ] Compared side by side with the mockups in WebKit at 390 × 844 and 320 × 568, in light and dark, with long titles. Nothing is cut off and the page doesn't scroll sideways.
