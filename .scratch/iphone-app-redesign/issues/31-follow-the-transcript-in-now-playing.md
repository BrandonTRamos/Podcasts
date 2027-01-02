# 31: Follow the transcript in Now Playing

**What to build:** A Transcript panel in Now Playing marks the cue being spoken and scrolls with it. The Listener can scroll away, come back, tap a cue to jump there, and search.

**Blocked by:** 28 (Open the episode menu in Now Playing), 29 (Read chapters and notes inside Now Playing)

**Status:** ready-for-agent

**Spec stories:** 126–131

**Spec sections:** "Panels inside Now Playing", in the [spec](../spec.md), which decides behavior where it and a mockup differ. Read "How to read them" and "Where the app differs from the prototype" there too.

**Mockups to build to.** Try each state in the prototype before starting.

| State | Light | Dark |
| --- | --- | --- |
| [Transcript panel](../mockups.html#panel-transcript) | [light](../screens/panel-transcript-light.png) | [dark](../screens/panel-transcript-dark.png) |
| [Searching the transcript panel](../mockups.html#panel-search) | [open light](../mockups.html#panel-search-light) | [open dark](../mockups.html#panel-search) |

Reuse the transcript's fetching, matching and count from the episode page.

- [ ] Transcript is offered for Library episodes that have one, never for a preview episode. It is fetched only when first opened, held in memory, and shown as plain text.
- [ ] The current cue is the last one starting at or before the position, on the original recording's clock.
- [ ] The current cue is at full strength and marked as current for assistive technology. Others are dimmed but legible. Changes aren't announced.
- [ ] The list keeps the current cue in the upper third. Scrolling by hand stops following and shows "Back to current". Choosing a cue resumes following.
- [ ] Tapping a timed cue seeks there and keeps playing or paused.
- [ ] Search, behind an icon in the head, reuses the existing matching and count. Choosing a result clears the search and seeks.
- [ ] With no timed cues it is plain, full-strength text. Loading and failure keep their words and Try again.
- [ ] The list redraws only on a change of cue, and a long transcript scrolls smoothly.
- [ ] Whole-app tests cover following, seeking and searching in timed and untimed transcripts, and that nothing is fetched before opening. Existing tests may change how they reach a control, and what they prove isn't weakened.
- [ ] Compared side by side with the mockups in WebKit at 390 × 844 and 320 × 568, in light and dark, with long titles. Nothing is cut off and the page doesn't scroll sideways.
