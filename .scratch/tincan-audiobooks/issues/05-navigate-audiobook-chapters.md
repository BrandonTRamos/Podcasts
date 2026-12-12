# 05: Navigate audiobook chapters

**What to build:** See the current chapter, jump between chapters and seek precisely within one while keeping the whole book's remaining time visible. Books without usable chapters remain fully seekable.

**Blocked by:** 03: Play books without disturbing podcasts

**Status:** ready-for-agent

**Spec stories:** 16–21, 32.

- [ ] Prefer validated Audiobookshelf chapters, then fall back to native embedded chapters. Keep distinct, finite starts in chronological order within the recording. Preserve short opening markers and keep audio before a first nonzero start reachable.
- [ ] Preserve descriptive titles. Display blank or numeric markers as Chapter 1, Chapter 2 and so on in playback order. End each chapter at the next start or the book's duration.
- [ ] Show chapter context in Now Playing and the mini player. Opening the chapter list highlights the current chapter and shows starts and lengths. Closing without a selection leaves playback unchanged.
- [ ] Chapter selection and previous or next chapter controls navigate only within the book. Respect the current paused or playing state. Skips across boundaries update chapter context without touching the podcast queue.
- [ ] Scrub within the active chapter and show its elapsed and remaining recorded time separately from whole-book percentage and time remaining. Send clamped absolute seeks to the shared player so the same operation works with or without ticket 04.
- [ ] Hide chapter controls and allow whole-book seeking when markers are absent or unusable. Validate the opening segment, exact boundaries and final chapter at different playback speeds.
- [ ] Exercise the complete app and native chapter reader with synthetic fixtures, including a 20-marker timeline with a ten-second opening, catalog precedence, embedded fallback, malformed data, missing chapters and late results after switching items. Preserve podcast chapter behavior.
