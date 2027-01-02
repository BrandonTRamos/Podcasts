# 17: Act on an episode from its page

**What to build:** An episode's page takes its color from the cover, says whether its main button will play, resume or pause, and offers Play next, Download and Mark played.

**Blocked by:** 03 (Give every screen the same tabs, chips, buttons and rows), 07 (Manage the queue and downloads from the episode menu)

**Status:** ready-for-agent

**Spec stories:** 80–83

**Spec sections:** "Episode page", "Now Playing", in the [spec](../spec.md), which decides behavior where it and a mockup differ. Read "How to read them" and "Where the app differs from the prototype" there too.

**Mockups to build to.** Try each state in the prototype before starting.

| State | Light | Dark |
| --- | --- | --- |
| [Episode page](../mockups.html#episode) | [light](../screens/episode-light.png) | [dark](../screens/episode-dark.png) |

Strengthen the shared backdrop here, following the contrast rule under "Now Playing" in the spec. Tickets 19 and 27 build on it. The sections below the actions are ticket 18.

- [ ] The cover's backdrop sits behind the top, more saturated and under a lighter wash, with no color read from the picture. Text reaches 4.5 to 1 over an all-black and an all-white cover in both themes, here and on the podcast page that shares the backdrop.
- [ ] The top row holds Back and the menu.
- [ ] A small cover sits beside one line of show, date, length and Ad-free marker. The cover and the show's name open the podcast.
- [ ] The main button, in solid accent, reads Play, Resume, Pause or Play again, with the length, or a bar and the time left. It acts as the ring does and keeps the present waiting and offline rules.
- [ ] Beneath it for Library episodes: Play next (Queued, which removes it), Download (the same states and confirmation as the menu's tile) and Mark played (Unplayed). They share the menu's messages and Undo.
- [ ] Interrupted, lost and failed downloads keep their message and actions below.
- [ ] A preview episode gets the backdrop and main button without the three actions.
- [ ] Whole-app tests cover each state of the main button and of each action. Existing tests may change how they reach a control, and what they prove isn't weakened.
- [ ] The Ad-free marker test's expectations stay as they are. Only the steps that reach a screen may change.
- [ ] Compared side by side with the mockups in WebKit at 390 × 844 and 320 × 568, in light and dark, with long titles. Nothing is cut off and the page doesn't scroll sideways.
