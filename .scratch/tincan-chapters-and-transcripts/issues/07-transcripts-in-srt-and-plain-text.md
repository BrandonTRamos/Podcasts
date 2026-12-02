# 07: Transcripts in SRT and plain text

**What to build:** Transcripts that a publisher gives as SRT or as plain text open as the others do. SRT has times to tap. Plain text has none, and reads as paragraphs. With this, every kind of transcript that ticket 01 stores can be read. (Spec: "Reading a transcript"; stories 30, 31.)

**Blocked by:** 06

**Status:** ready-for-agent

**Read first:** the spec's "Reading a transcript"; ticket 06's parsers and their tests, which this adds to.

- [ ] A file with SRT's timing lines is read as SRT: each block's start and text, with its formatting tags removed. Hours past 99, and a full stop in place of the comma before the milliseconds, are read
- [ ] SRT passages are joined into cues by the same rule as the other timed formats
- [ ] Anything that is not WebVTT, JSON or SRT is read as plain text: one cue for each paragraph, with no time and no speaker. Paragraphs are not joined
- [ ] The stored kind decides only when the content doesn't: a file stored as SRT that is really WebVTT is read as WebVTT
- [ ] A file that is plainly not a transcript, such as an HTML page sent in place of a missing file, is answered as none and not shown as text
- [ ] The same limits apply: 10 MB for the file, 1 MB for the cues' text
- [ ] On the episode's screen, a plain text transcript shows as paragraphs with no time buttons
- [ ] Ticket 06's answer for a kind not read yet is gone
- [ ] Tests cover each format through the handler, mislabelled files, empty files, and a plain text transcript through the whole app
- [ ] The parsers are run once over real SRT and plain text transcripts from public feeds, and the pull request says what was found. No file is committed
- [ ] `npm run check` is green
