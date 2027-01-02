# 02: Swipe from the left edge to go back

**What to build:** On any screen with a Back button, the Listener can swipe right from the left edge to go back.

**Blocked by:** 01 (Go back to the screen I came from)

**Status:** ready-for-agent

**Spec stories:** 5, 19, 20

**Spec sections:** "Navigation", in the [spec](../spec.md), which decides behavior where it and a mockup differ. Read "How to read them" and "Where the app differs from the prototype" there too.

**Mockups to build to.** Try each state in the prototype before starting.

| State | Light | Dark |
| --- | --- | --- |
| [Podcast page](../mockups.html#podcast) | [light](../screens/podcast-light.png) | [dark](../screens/podcast-dark.png) |
| [Episode page](../mockups.html#episode) | [light](../screens/episode-light.png) | [dark](../screens/episode-dark.png) |

The mockups show the Back button this gesture stands in for. Try the gesture itself in the prototype.

- [ ] A rightward drag that starts within about 20 points of the left edge does what Back does, on every screen that has a Back button.
- [ ] The screen follows the finger and settles back if let go early. An interrupted drag leaves nothing shifted.
- [ ] It shares the existing gesture ownership, so it never also swipes a row, drags, pulls to refresh or opens a menu.
- [ ] It is off at a tab's root, while a menu, dialog or sheet is open, and in Now Playing.
- [ ] With reduced motion it still goes back, without the movement. The Back button stays.
- [ ] Whole-app tests cover going back, letting go early, and each case where the gesture is off or yields. Existing tests may change how they reach a control, and what they prove isn't weakened.
