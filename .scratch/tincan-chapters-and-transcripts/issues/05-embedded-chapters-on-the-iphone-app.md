# 05: Embedded chapters on the iPhone app

**What to build:** On the iPhone app, an episode whose audio file holds chapters shows them in now playing, streamed or downloaded, online or off. They are used when the episode has no published chapters, and before show-notes chapters. Reading them never delays or interrupts the audio. (Spec: "Embedded chapters on the iPhone app", "Which chapters are used"; stories 3, 6, 42, 44.)

**Blocked by:** 02

**Status:** done

**Read first:** `docs/iphone/README.md`, then `capacitor-and-swift.md` ("Swift unit tests" and "Adding to the native bridge") and `native-audio.md`; ADR 2; the comments in the native audio interface, which say what the audio part must do. For the human step, `docs/iphone/phone-checks.md`.

**Human step:** the owner installs a build of this branch from TestFlight and plays one episode whose file holds chapters. No locked time is needed. Stop and say exactly what to try, one step per message.

- [x] A pure Swift helper, with no Apple audio in it, turns what a file gave into the chapters reported: starts that are numbers of seconds, zero or more; in order; one for each start; titles trimmed and cut to 200 characters; at most 100; fewer than two is none. It has unit tests in the macOS test target
- [x] When an episode's file is ready, native code reads its chapters with Apple's API, off the main queue. Playback never waits for it. A file with none, or a failed read, changes nothing
- [x] It reads them for a stream and for a stored copy, and again when one replaces the other
- [x] A result that arrives after another episode has loaded is thrown away
- [x] The loaded episode's state, as native code reports it, carries its chapters once read. They are missing until then, and when the file has none
- [x] JavaScript is told when they arrive, and never in the background: it asks on its return, and gets them then
- [x] A page that joins a player already playing gets the chapters with the state
- [x] The playback log has a line when chapters are read, with how many and no titles
- [x] The player's state, as the app sees it, carries the loaded file's embedded chapters. The web's player reports none
- [x] Now playing uses published chapters, then embedded chapters, then show-notes chapters: the first with two or more inside the file's length. None waits for another
- [x] Offline, with a downloaded episode, embedded chapters show
- [x] A test on the macOS runner reads a small MP4 and a small MP3, each with chapters, through Apple's real API. What it showed for MP3 is recorded in `docs/iphone/`. If MP3 chapters are not read, the ticket ships what works and adds a follow-up ticket to this feature for a reader of our own. It doesn't write one
- [x] The fake native audio can say which chapters the loaded file holds, and when. Tests drive the whole app over the fake native bridge: chapters arriving after loading, arriving while in the background, a page joining, moving on to the next episode, and each order of sources
- [x] The existing iPhone and chapters tests pass with no assertion changed
- [x] `docs/iphone/` says what was found, and what a later ticket needs to know. `CONTEXT.md` gains **Embedded chapters**
- [x] `npm run check` is green, and the pull request's checks are green, the Swift compile and the Swift tests among them
- [x] On the phone: an episode whose file holds chapters shows them in now playing, streamed and downloaded. Result recorded under `## Comments`

## Comments

- 2026-12-01: everything but the phone check is done (PR #104). Apple's API read all three chapters of both the MP4 and the MP3 on the macOS runner, so no follow-up ticket for a reader of our own: see "Embedded chapters" in `docs/iphone/native-audio.md`. The phone check is still to do, so the status stays `ready-for-agent`.
- 2026-12-02: build 17.1, from the integration branch `ticket/01-08-chapters-and-transcripts` at `f2f6276`, showed only a white screen on the phone. Cause: a ticket branch's build talks to the production backend, which didn't have `Episode.transcriptKind` yet (ticket 06). The client asks for that field, and Amplify throws `transcriptKind is not a field of model Episode` while it builds the query, before anything draws. The owner went back to build 16.1, and the app was normal again. So the phone check is done on the build from `main` once PR #101 has merged and production has the new backend. Recorded in `docs/iphone/phone-checks.md`.
- 2026-12-02, phone check, on build 18.1 from `main` at `8849beb` (PR #101 merged, production deployed). Episode: Accidental Tech Podcast 719, "Mutually Assured Decompilation". Its feed has no chapters file and its show notes no timestamps, so any chapters shown came from the file (ID3 CHAP frames, 15 chapters; first title "Improvis", as written in the file).
  - Streamed: now playing showed "Ch 1 / 15 · Improvis", the previous and next buttons, and the marks on the seek bar. Tapping the title opened the Chapters list with every chapter, its start and length, and the playing one marked.
  - Downloaded, in airplane mode: now playing showed "Ch 3 / 15 · T3 Code" and the marks.
  - Not looked at: the playback log's `chapters read` lines, and locked listening.
  - Seen in passing: the Chapters list's rows are centred, not left-aligned. Cosmetic, not part of this ticket.
