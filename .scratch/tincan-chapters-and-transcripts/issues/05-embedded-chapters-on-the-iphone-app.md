# 05: Embedded chapters on the iPhone app

**What to build:** On the iPhone app, an episode whose audio file holds chapters shows them in now playing, streamed or downloaded, online or off. They are used when the episode has no published chapters, and before show-notes chapters. Reading them never delays or interrupts the audio. (Spec: "Embedded chapters on the iPhone app", "Which chapters are used"; stories 3, 6, 42, 44.)

**Blocked by:** 02

**Status:** ready-for-agent

**Read first:** `docs/iphone/README.md`, then `capacitor-and-swift.md` ("Swift unit tests" and "Adding to the native bridge") and `native-audio.md`; ADR 2; the comments in the native audio interface, which say what the audio part must do. For the human step, `docs/iphone/phone-checks.md`.

**Human step:** the owner installs a build of this branch from TestFlight and plays one episode whose file holds chapters. No locked time is needed. Stop and say exactly what to try, one step per message.

- [ ] A pure Swift helper, with no Apple audio in it, turns what a file gave into the chapters reported: starts that are numbers of seconds, zero or more; in order; one for each start; titles trimmed and cut to 200 characters; at most 100; fewer than two is none. It has unit tests in the macOS test target
- [ ] When an episode's file is ready, native code reads its chapters with Apple's API, off the main queue. Playback never waits for it. A file with none, or a failed read, changes nothing
- [ ] It reads them for a stream and for a stored copy, and again when one replaces the other
- [ ] A result that arrives after another episode has loaded is thrown away
- [ ] The loaded episode's state, as native code reports it, carries its chapters once read. They are missing until then, and when the file has none
- [ ] JavaScript is told when they arrive, and never in the background: it asks on its return, and gets them then
- [ ] A page that joins a player already playing gets the chapters with the state
- [ ] The playback log has a line when chapters are read, with how many and no titles
- [ ] The player's state, as the app sees it, carries the loaded file's embedded chapters. The web's player reports none
- [ ] Now playing uses published chapters, then embedded chapters, then show-notes chapters: the first with two or more inside the file's length. None waits for another
- [ ] Offline, with a downloaded episode, embedded chapters show
- [ ] A test on the macOS runner reads a small MP4 and a small MP3, each with chapters, through Apple's real API. What it showed for MP3 is recorded in `docs/iphone/`. If MP3 chapters are not read, the ticket ships what works and adds a follow-up ticket to this feature for a reader of our own. It doesn't write one
- [ ] The fake native audio can say which chapters the loaded file holds, and when. Tests drive the whole app over the fake native bridge: chapters arriving after loading, arriving while in the background, a page joining, moving on to the next episode, and each order of sources
- [ ] The existing iPhone and chapters tests pass with no assertion changed
- [ ] `docs/iphone/` says what was found, and what a later ticket needs to know. `CONTEXT.md` gains **Embedded chapters**
- [ ] `npm run check` is green, and the pull request's checks are green, the Swift compile and the Swift tests among them
- [ ] On the phone: an episode whose file holds chapters shows them in now playing, streamed and downloaded. Result recorded under `## Comments`
