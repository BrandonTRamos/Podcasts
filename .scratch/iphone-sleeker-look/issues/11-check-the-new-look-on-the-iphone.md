# 11: Check the new look on the iPhone

**What to build:** Proof, on the owner's iPhone, that the new gestures, blur and Ad-free marker work in the app's web view, which only a phone can show.

**Blocked by:** 02 (Open an episode's menu by touch and hold, and from its page), 04 (Group Latest by day), 05 (Take the boxes off the Queue, Downloads and Search), 06 (Calm the mini player and soften what passes under the bars), 09 (Color the backdrop from the cover), 10 (Show the Library as covers)

**Status:** ready-for-human

**Spec stories:** 1–4, 17, 20, 21, 33, 46, 49, 53, 57, 58

**Spec sections:** "Testing Decisions", in the [spec](../spec.md), which decides behavior where it and a mockup differ.

**Mockups to build to.** Open them before starting. The "Proposed" phones are the target.

| Screen | Light | Dark |
| --- | --- | --- |
| [Latest](../mockups.html#latest) | [light](../screens/latest-light.png) | [dark](../screens/latest-dark.png) |
| [Episode menu](../mockups.html#menu) | [light](../screens/menu-light.png) | [dark](../screens/menu-dark.png) |
| [Queue](../mockups.html#queue) | [light](../screens/queue-light.png) | [dark](../screens/queue-dark.png) |
| [Library](../mockups.html#library) | [light](../screens/library-light.png) | [dark](../screens/library-dark.png) |
| [Podcast page](../mockups.html#podcast) | [light](../screens/podcast-light.png) | [dark](../screens/podcast-dark.png) |
| [Now Playing](../mockups.html#playing) | [light](../screens/playing-light.png) | [dark](../screens/playing-dark.png) |

Follow `docs/iphone/phone-checks.md`, and "Guiding the owner" in `docs/agents/issue-tracker.md`: one step per message. An agent prepares and guides it, in one short sitting, on the build from `main` once all the others have merged. Don't commit screenshots, which would show the owner's library.

- [ ] The build's commit has all ten tickets, and automated checks pass, before the owner is asked for anything.
- [ ] The Ad-free marker shows on Latest, a podcast's page, the Queue, Downloads and an episode's page, for episodes that had it before the update.
- [ ] Holding a row opens its menu, and letting go does nothing else. A scroll that starts on a row opens nothing.
- [ ] A cover drags to another line and into another category.
- [ ] The seek bar drags easily across chapters.
- [ ] A podcast's page scrolls smoothly with its backdrop, and Now Playing opens smoothly.
- [ ] Rows pass under the tab bar without blanking, and the owner is content with the fade and the mini player.
- [ ] VoiceOver, on one row: the ring, title, marker and menu button make sense.
- [ ] Record the build, iOS version, what was seen and what wasn't tried, under Comments. Leave anything untried unticked. Faults found become tickets.
