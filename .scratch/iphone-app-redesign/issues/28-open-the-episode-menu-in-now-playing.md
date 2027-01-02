# 28: Open the episode menu in Now Playing

**What to build:** A menu button in Now Playing opens the same menu as anywhere else for the episode being heard, with a way to its page.

**Blocked by:** 27 (Redesign Now Playing and pull it down to close)

**Status:** ready-for-agent

**Spec stories:** 113

**Spec sections:** "Now Playing", "Episode menu", in the [spec](../spec.md), which decides behavior where it and a mockup differ. Read "How to read them" and "Where the app differs from the prototype" there too.

**Mockups to build to.** Try each state in the prototype before starting.

| State | Light | Dark |
| --- | --- | --- |
| [Menu in Now Playing](../mockups.html#playing-menu) | [light](../screens/playing-menu-light.png) | [dark](../screens/playing-menu-dark.png) |

The player doesn't hold an episode's publication date and may not know whether it has a transcript. Add one lookup of the loaded episode in the Library, which ticket 31 reuses.

- [ ] The menu button sits at the right of the top row for Library episodes. Audiobooks and preview episodes have none.
- [ ] The publication date and whether there is a transcript come from the Library, and are right after native advancement and after a relaunch.
- [ ] An episode reached in Sequential playback but not yet kept has no menu.
- [ ] The tiles are Add, Episode and the download tile. Episode opens the episode's page with its date, and Back returns to Now Playing.
- [ ] Every other action behaves as in the menu elsewhere. Messages and Undo show clear of the controls.
- [ ] The output picker hides while the sheet is open.
- [ ] Whole-app tests cover the menu after choosing, advancing and relaunching, and each case without one. Existing tests may change how they reach a control, and what they prove isn't weakened.
- [ ] Compared side by side with the mockups in WebKit at 390 × 844 and 320 × 568, in light and dark, with long titles. Nothing is cut off and the page doesn't scroll sideways.
