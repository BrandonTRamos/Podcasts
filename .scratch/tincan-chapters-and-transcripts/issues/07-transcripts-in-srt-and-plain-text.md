# 07: Transcripts in SRT and plain text

**What to build:** Transcripts that a publisher gives as SRT or as plain text open as the others do. SRT has times to tap. Plain text has none, and reads as paragraphs. With this, every kind of transcript that ticket 01 stores can be read. (Spec: "Reading a transcript"; stories 30, 31.)

**Blocked by:** 06

**Status:** done

**Read first:** the spec's "Reading a transcript"; ticket 06's parsers and their tests, which this adds to.

- [x] A file with SRT's timing lines is read as SRT: each block's start and text, with its formatting tags removed. Hours past 99, and a full stop in place of the comma before the milliseconds, are read
- [x] SRT passages are joined into cues by the same rule as the other timed formats
- [x] Anything that is not WebVTT, JSON or SRT is read as plain text: one cue for each paragraph, with no time and no speaker. Paragraphs are not joined
- [x] The stored kind decides only when the content doesn't: a file stored as SRT that is really WebVTT is read as WebVTT
- [x] A file that is plainly not a transcript, such as an HTML page sent in place of a missing file, is answered as none and not shown as text
- [x] The same limits apply: 10 MB for the file, 1 MB for the cues' text
- [x] On the episode's screen, a plain text transcript shows as paragraphs with no time buttons
- [x] Ticket 06's answer for a kind not read yet is gone
- [x] Tests cover each format through the handler, mislabelled files, empty files, and a plain text transcript through the whole app
- [x] The parsers are run once over real SRT and plain text transcripts from public feeds, and the pull request says what was found. No file is committed
- [x] `npm run check` is green

**What was chosen:**

- A file is SRT when a block's first or second line is a timing line (`h+:m:s[,.]f -->`). Text in a block with no timing line, as a blank line inside a cue makes, goes on the passage before. `{\an8}`-style position codes go with the tags. Character references are left as written, as in JSON.
- Plainly not a transcript, answered none: a page starting `<!DOCTYPE html`, `<html` or `<?xml`, and JSON that is a list or an object without `segments`.
- Content always decides: with plain text taking whatever else is left, the stored kind is never needed.
- Speakers written into the text (`Justin: …`), as Transistor and Buzzsprout do in SRT and plain text, are left in the text: the formats don't name speakers.
