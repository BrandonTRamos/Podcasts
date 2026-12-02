# 03: The list of chapters in now playing

**What to build:** In now playing, tapping the chapter's title opens the list of the episode's chapters. Each shows its title, start and length, and the one playing is marked. Tapping one goes straight to its start. It works on the show-notes chapters that TinCan has today, and on any other kind as later tickets add them. (Spec: "The chapter list"; stories 9 to 16.)

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

**Read first:** the spec's "The chapter list"; now playing's chapter bar, and its dialog for choosing a skip, which is the pattern to follow; the chapters tests.

- [ ] The chapter's title in now playing is a button, with a name that says it opens the chapters. Before the first chapter, where the bar says how many there are, it opens them too
- [ ] It opens a dialog titled Chapters, with every chapter in order, each a button with its title, its start and its length
- [ ] A chapter's length runs to the next one's start, and the last one's to the end of the file. The last has none when the file's length isn't known
- [ ] The chapter playing is marked, is said to be current to a screen reader, and is in view as the list opens. Before the first chapter, none is marked
- [ ] Choosing a chapter seeks to its start and closes the list. A paused episode stays paused, and a playing one plays on
- [ ] Escape, a tap outside and a Close button close it without seeking
- [ ] While the file has failed, the chapters can't be chosen
- [ ] The list follows the chapters in use: if they change while it is open, it shows the new ones
- [ ] The previous and next buttons and the seek bar's marks are unchanged
- [ ] The list is usable at phone width, with a long list scrolling inside the dialog and long titles wrapping
- [ ] Tests drive the whole app over the fakes, finding things by role and name
- [ ] The existing chapters tests pass with no assertion changed, beyond the title having become a button
- [ ] `npm run check` is green
