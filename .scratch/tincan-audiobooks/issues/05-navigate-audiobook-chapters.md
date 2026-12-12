# 05: Navigate audiobook chapters

**What to build:** See the current chapter, jump between chapters and seek precisely within one while keeping the whole book's remaining time visible. Books without usable chapters remain fully seekable.

**Blocked by:** 03: Play books without disturbing podcasts

**Status:** done

**Spec stories:** 16–21, 32.

- [x] Prefer validated Audiobookshelf chapters, then fall back to native embedded chapters. Keep distinct, finite starts in chronological order within the recording. Preserve short opening markers and keep audio before a first nonzero start reachable.
- [x] Preserve descriptive titles. Display blank or numeric markers as Chapter 1, Chapter 2 and so on in playback order. End each chapter at the next start or the book's duration.
- [x] Show chapter context in Now Playing and the mini player. Opening the chapter list highlights the current chapter and shows starts and lengths. Closing without a selection leaves playback unchanged.
- [x] Chapter selection and previous or next chapter controls navigate only within the book. Respect the current paused or playing state. Skips across boundaries update chapter context without touching the podcast queue.
- [x] Scrub within the active chapter and show its elapsed and remaining recorded time separately from whole-book percentage and time remaining. Send clamped absolute seeks to the shared player so the same operation works with or without ticket 04.
- [x] Hide chapter controls and allow whole-book seeking when markers are absent or unusable. Validate the opening segment, exact boundaries and final chapter at different playback speeds.
- [x] Exercise the complete app and native chapter reader with synthetic fixtures, including a 20-marker timeline with a ten-second opening, catalog precedence, embedded fallback, malformed data, missing chapters and late results after switching items. Preserve podcast chapter behavior.

## Comments

### Implementation and verification, 2026-12-12

Implemented on the integration branch's ticket 03 base. The checkmarks cover implementation and synthetic test coverage. Apple runtime verification remains separate.

- Swift keeps catalog markers with the native track. It uses the player's duration when available and rechecks the source when that duration changes. As in the existing chapter list, a usable source has at least two distinct starts in the recording. The native reader uses the playing asset when the catalog has no usable list. The bridge reports only the selected chapters for the loaded recording.
- The app displays chapter times and whole-book progress in recorded seconds. A scrub adds the chapter's start before calling the shared absolute seek. Before a nonzero first marker, the whole recording remains seekable. Previous at that marker returns to zero. Podcast chapter controls retain their existing behavior.
- Complete-app tests cover 20 markers, a ten-second opening, the list and its current row, closing and selecting, jumps, skips, the mini player, a nonzero first marker, the last chapter at 2×, whole-book seeking, queue order and a late report after switching books.
- The native player tests use controlled catalog responses and a generated 29-second silent AAC M4B. FFprobe confirmed 20 numeric markers starting at 0, then 10 through 28 seconds. Tests include mixed malformed entries, duplicate and out-of-bounds starts, playback-order numbering, embedded fallback and catalog precedence after a duration correction.
- Node 24.24.0 passed `npm run check` (lint, client and backend type checks, 1,005 tests in 70 files) and `npm run sync:iphone` (production client build and Capacitor sync). `git diff --check` passed.
- Swift 6.1.2 on Linux parsed the changed Swift files. A temporary SwiftPM harness passed 105 tests covering the shelf, track selection, chapter handling, queue player, interruptions, Now Playing, position and upcoming queue. The harness used Swift Crypto, Linux networking adaptations, stand-ins for Apple assets and observers, the production lock-screen rate calculation and FFprobe's extracted markers in place of AVFoundation. The Xcode project parsed with both App and AppTests targets.
- Unrun locally on Linux were the Xcode build, macOS Swift suite with the real AVFoundation reader and physical iPhone checks. No live server, private recording, account or release build was used.
