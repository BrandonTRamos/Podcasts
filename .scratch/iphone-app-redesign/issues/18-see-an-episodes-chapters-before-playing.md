# 18: See an episode's chapters before playing

**What to build:** An episode's page lists its chapters before it is played, and tapping one plays from there. Notes, transcript and links sit in tabs on the page.

**Blocked by:** 17 (Act on an episode from its page)

**Status:** ready-for-agent

**Spec stories:** 84–90

**Spec sections:** "Episode page", in the [spec](../spec.md), which decides behavior where it and a mockup differ. Read "How to read them" and "Where the app differs from the prototype" there too.

**Mockups to build to.** Try each state in the prototype before starting.

| State | Light | Dark |
| --- | --- | --- |
| [Episode page](../mockups.html#episode) | [light](../screens/episode-light.png) | [dark](../screens/episode-dark.png) |
| [Episode chapters](../mockups.html#episode-chapters) | [light](../screens/episode-chapters-light.png) | [dark](../screens/episode-chapters-dark.png) |
| [Episode transcript](../mockups.html#episode-transcript) | [light](../screens/episode-transcript-light.png) | [dark](../screens/episode-transcript-dark.png) |
| [An episode's links](../mockups.html#episode-links) | [open light](../mockups.html#episode-links-light) | [open dark](../mockups.html#episode-links) |

Separate the chapter list from its dialog so that one list serves this page and Now Playing. The dialog keeps working until ticket 29 replaces it. Now Playing's dialog may adopt the shared list now or in ticket 29.

- [ ] Underlined tabs: Notes, Chapters with its count, Transcript, Links. Notes opens first. The others appear only when there is something in them, and with only Notes no tabs show.
- [ ] Chapters come from the same sources and rules as Now Playing: Published chapters and Show-notes chapters before loading, with Embedded chapters joining once the player has read them. A preview episode has Show-notes chapters only.
- [ ] The shared list shows number, title, start and length. The current chapter has a bar and its time left, and earlier ones are dimmed with a check. Pictures, links and accessible names stay.
- [ ] Choosing a chapter does what a timestamp in the notes does.
- [ ] Notes sit on the page without a card, at about 17px. Sanitising is unchanged and timestamps look like small play pills.
- [ ] The transcript keeps its search, and only a cue's time starts audio. Without a search, "Jump to where you are" scrolls to the cue at the saved position.
- [ ] Links is a grouped list with each link's words and short address.
- [ ] Whole-app tests cover which sections show, choosing a chapter loaded and unloaded, and jumping in the transcript. Existing tests may change how they reach a control, and what they prove isn't weakened.
- [ ] The Ad-free marker test's expectations stay as they are. Only the steps that reach a screen may change.
- [ ] Compared side by side with the mockups in WebKit at 390 × 844 and 320 × 568, in light and dark, with long titles. Nothing is cut off and the page doesn't scroll sideways.
