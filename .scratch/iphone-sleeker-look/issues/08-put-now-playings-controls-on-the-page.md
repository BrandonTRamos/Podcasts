# 08: Put Now Playing's controls on the page

**What to build:** Now Playing has a larger cover, a progress bar split at the chapters, and speed, show notes and queue in one row at the foot, with no boxes.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

**Spec stories:** 47–52, 60

**Spec sections:** "Now Playing", in the [spec](../spec.md), which decides behavior where it and a mockup differ.

**Mockups to build to.** Open them before starting. The "Proposed" phones are the target.

| Screen | Light | Dark |
| --- | --- | --- |
| [Now Playing](../mockups.html#playing) | [light](../screens/playing-light.png) | [dark](../screens/playing-dark.png) |

The backdrop is ticket 09. Until then the page is plain. The screen also serves audiobooks and previews: check each.

- [ ] The top has only Close. The foot has Speed, Show notes and Queue, each with its word. An audiobook has Speed and Book details.
- [ ] The cover is as wide as the text, and gives up height first on a short screen, so that all controls stay on it.
- [ ] The chapter's title opens the list. After it come its place, such as "3 of 6", and the previous and next buttons, which work as before. With no chapters there is no such line.
- [ ] The seek bar is in segments with a gap at each chapter's start. It is still one slider with its present name and values, and a target at least 44 points high. Its thumb shows only while dragged or focused.
- [ ] The times under the bar, and an audiobook's progress line and chapter-long bar, are as before.
- [ ] Holding a skip button still sets its length. Speed keeps two decimals, its mark for Voice Boost and Smart Speed, and its drawer, which opens above the foot.
- [ ] Playing in order, Caught up, Next, Skip episode, Retry and the publisher's version keep their words and actions, without a card.
- [ ] Whole-app tests cover seeking across chapters and the foot for an episode, an audiobook and a preview. Present chapter, speed and sequence tests change only in how they reach a control.
- [ ] The existing Ad-free tests, and the marker test from ticket 01 once it is in, pass unedited. If one fails, fix the change and not the test.
- [ ] Compared side by side with the mockups in WebKit at 390 × 844 and 320 × 568, in light and dark, with long titles and the mini player showing. Nothing is cut off and the page doesn't scroll sideways.
