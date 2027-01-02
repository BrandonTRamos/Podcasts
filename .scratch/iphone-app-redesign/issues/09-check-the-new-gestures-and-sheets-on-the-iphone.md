# 09: Check the new gestures and sheets on the iPhone

**What to build:** Proof, on a real iPhone, that the edge swipe, row swipes, sheets and Undo work in the app's web view, which only a phone can show.

**Blocked by:** 02 (Swipe from the left edge to go back), 08 (Swipe an episode to queue it or mark it played)

**Status:** ready-for-agent

**Spec stories:** 5, 10, 11, 13, 20, 25, 28

**Spec sections:** "Testing Decisions", in the [spec](../spec.md), which decides behavior where it and a mockup differ. Read "How to read them" and "Where the app differs from the prototype" there too.

**Mockups to build to.** Try each state in the prototype before starting.

| State | Light | Dark |
| --- | --- | --- |
| [Episode swiped](../mockups.html#swipe) | [light](../screens/swipe-light.png) | [dark](../screens/swipe-dark.png) |
| [Message with Undo](../mockups.html#undo) | [light](../screens/undo-light.png) | [dark](../screens/undo-dark.png) |
| [Episode menu](../mockups.html#menu) | [light](../screens/menu-light.png) | [dark](../screens/menu-dark.png) |
| [Podcast page](../mockups.html#podcast) | [light](../screens/podcast-light.png) | [dark](../screens/podcast-dark.png) |

Follow the repository's phone checks notes and "Guiding the owner" in the issue tracker notes: one step per message. An agent prepares and guides one short sitting on the build from `main`. Don't commit screenshots or show titles. Later tickets don't wait for this one.

- [ ] The build's commit has tickets 02 and 08, and automated checks pass, before the owner is asked for anything.
- [ ] The edge swipe goes back from a podcast's page and an episode's page, and settles back when let go early.
- [ ] Swiping a row on Latest and on a podcast's page uncovers its actions. Scrolling from a row and pulling to refresh still work.
- [ ] Holding a row opens the sheet and letting go chooses nothing. Pulling the sheet down closes it.
- [ ] Undo restores an episode marked played.
- [ ] With VoiceOver, one row's actions and Undo can be reached.
- [ ] Record the build, iOS version, what was seen and what wasn't tried under Comments. Leave anything untried unticked. Faults found become tickets.
