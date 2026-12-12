# 04: Save and resume books on the iPhone

**What to build:** Keep a separate place in each book, including while locked or disconnected. Resume the most recent unfinished book in one tap, find other started books in In Progress and replay finished books.

**Blocked by:** 03: Play books without disturbing podcasts

**Status:** done

**Spec stories:** 4, 10–13, 20, 25–28, 31–33. Ticket 06 syncs the durable listening changes to AWS.

- [x] Swift durably records book ID, absolute recorded seconds, finished state and device change time every 60 seconds during playback. This works with JavaScript suspended and AWS unavailable.
- [x] Save immediately on pause, completed seek, interruption, backgrounding, switch, disconnect and natural end. Preserve a deliberate rewind, including a seek to zero. Never replace a saved place with zero on mere load, or with a failed or superseded seek target.
- [x] Keep pending listening changes through termination and relaunch. Recover the newest local place per book independently of episodes or other editions. Scope pending changes to the signed-in owner. Disconnect retains the place for reconnection.
- [x] Opening a different book loads it paused at its saved place. Resume starts directly there. Switching back to a podcast preserves both positions. Use absolute recorded time so chapter support can be added independently.
- [x] Continue listening shows the most recently changed unfinished book and never duplicates it in the grid. Hide the section when empty. Label started, unfinished books in In Progress alongside episodes. Show percentage and remaining recorded time at every speed, including on the cached shelf during an outage.
- [x] Only a natural end finishes the book. Stop without advancing the podcast queue, remove it from unfinished lists and offer Replay. Replay clears finished state and starts at zero.
- [x] Test checkpoint timing, immediate saves and cancellation in Swift. Rebuild the app over surviving fake device state and verify restart, rewind, disconnect, cached display, multiple books, completion, Replay and episode switching without a network.

## Comments

### Implementation and verification, 2026-12-12

The checkmarks cover implementation and synthetic tests on the integration branch. Ticket 06 owns AWS reconciliation. Ticket 07 owns physical iPhone acceptance.

- Swift stores each book change in the existing protected, synchronized listening journal. A `book` line carries `owner` (Cognito subject), `bookId`, absolute `position`, `finished`, `at` in device milliseconds and a unique change ID. Empty episode and podcast fields let older builds preserve the line. The player reads the latest matching entry when opening a book. The bridge returns pending entries in order only for the active owner. These entries remain pending for ticket 06. Disconnect preserves them. Explicit TinCan sign-out still forgets unsent changes.
- Playback uses a monotonic 60-second deadline on native position callbacks, independent of speed and JavaScript. Completed seeks and natural ends save immediately. A seek to the end alone remains unfinished. A failed load or superseded seek cannot replace the last known place. Replay records zero on successful positioning.
- The app restores the shelf and In Progress from the journal, including when session renewal has to wait. Complete-app tests cover a locked rewind followed by an offline restart, owner isolation, two editions, disconnect and reconnect, Replay after termination, and switching back to a downloaded episode offline with its speed, effects and queue intact.
- Swift 6.1.2 parsed the changed sources on Linux. A temporary SwiftPM harness passed 108 XCTest cases, including checkpoint timing at 1.25×, immediate saves, cancelled seeks, completion, Replay, and retry after a journal read failure. It stripped Apple-only imports, supplied stand-ins for AVAsset and chapter reading, and adapted test discovery for Linux. The existing backup-exclusion test failed on Linux because Foundation returned nil for the file resource flag. It was excluded from the passing run and needs the macOS suite.
- Unrun locally were Xcode compilation, the full macOS suite, real AVFoundation playback, locked iPhone acceptance and live services. No recording or account from the owner was used.
- Node 24.24.0 passed `npm run check` (lint, client and backend type checks, 1,005 tests in 70 files) and `npm run sync:iphone` (client build and Capacitor sync). `git diff --check` passed.

### Integration with ticket 05, 2026-12-12

- All four PR checks passed on the original ticket 04 commit `fb84d77`, including the macOS Swift tests and unsigned iPhone build. Merging `dde9daf` preserved both sets of native player tests, including the controllable checkpoint clock, temporary journal cleanup and catalog stream fixtures.
- A complete-app regression test scrubs to 173.25 seconds in a chapter starting at 10 seconds. With the original ticket 04 seek control, the fake native journal recorded 173.25 seconds. With ticket 05 integrated, it records 183.25 seconds. After relaunch, Continue listening shows 5% and 58 minutes left. Resume loads 183.25 seconds and the slider returns to 173.25 seconds when the chapters arrive.
- Node 24.24.0 passed all 26 audiobook tests and `npm run check` (lint, client and backend type checks, 1,011 tests in 70 files). `npm run sync:iphone` passed with no tracked iOS changes from sync. Both Xcode targets parsed and `git diff --check` passed. The combined Swift tests and unsigned build require macOS CI. Physical iPhone acceptance remains with ticket 07.
