# 30: See what is next inside Now Playing

**What to build:** Now Playing shows the next queued episode with a button to skip to it, and a Queue panel lists what follows.

**Blocked by:** 29 (Read chapters and notes inside Now Playing)

**Status:** ready-for-agent

**Spec stories:** 118, 119, 134–136, 22

**Spec sections:** "Now Playing", "Panels inside Now Playing", in the [spec](../spec.md), which decides behavior where it and a mockup differ. Read "How to read them" and "Where the app differs from the prototype" there too.

**Mockups to build to.** Try each state in the prototype before starting.

| State | Light | Dark |
| --- | --- | --- |
| [Now Playing](../mockups.html#playing) | [light](../screens/playing-light.png) | [dark](../screens/playing-dark.png) |
| [Playing in order](../mockups.html#playing-order) | [light](../screens/playing-order-light.png) | [dark](../screens/playing-order-dark.png) |
| [Queue panel](../mockups.html#panel-queue) | [light](../screens/panel-queue-light.png) | [dark](../screens/panel-queue-dark.png) |
| [Queue panel in order](../mockups.html#panel-order) | [light](../screens/panel-order-light.png) | [dark](../screens/panel-order-dark.png) |

Skipping uses the command the player already has for the lock screen's next button.

- [ ] For an ordinary episode, "Up next" under the controls shows the cover and title of the next queued episode and opens the Queue panel. With nothing queued it reads "Nothing up next".
- [ ] Its Next button does what the lock screen's does. An episode that will stop at its end shows neither.
- [ ] During Sequential playback the Playing in order words open the Queue panel.
- [ ] The foot's Queue button opens the panel, and a panel that the next episode lacks falls back to it.
- [ ] The panel lists the Manual queue with a ring to play and a button to remove, with Undo. A title opens the episode. Each row ends its details with the Ad-free marker.
- [ ] Edit queue closes Now Playing and opens the Queue tab.
- [ ] During Sequential playback the panel lists up to the next 20 episodes of the Episode order from the copy saved on the device, read only, or only the next one without that copy. It says how many episodes wait in the Manual queue.
- [ ] Whole-app tests cover Up next and the panel in each playback mode, removing with Undo, and a missing saved order. Existing tests may change how they reach a control, and what they prove isn't weakened.
- [ ] The Ad-free marker test gains the same check for this new place. Its existing expectations stay as they are.
- [ ] Compared side by side with the mockups in WebKit at 390 × 844 and 320 × 568, in light and dark, with long titles. Nothing is cut off and the page doesn't scroll sideways.
