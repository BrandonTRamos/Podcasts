# 03: Play books without disturbing podcasts

**What to build:** Open a book from Library and listen through Now Playing, the mini player and the lock screen. Move between books and podcasts without changing the podcast queue or losing podcast preferences.

**Blocked by:** 02: Stream audiobooks directly from Thor

**Status:** done

**Spec stories:** 4, 13, 16, 21–24, 32–34. Ticket 04 persists the book's place. Ticket 05 adds chapter context.

- [x] Treat a book as a distinct playable item. Opening another book saves and pauses the outgoing episode when applicable, then loads the selected recording paused. Reopening the loaded item preserves playback intent. Report absolute position, duration and successful seeks to the app and native listening change handling.
- [x] Show cover, title and author in the shared player views as space allows. Provide book details in place of episode actions. Play, pause, whole-book seeking and the configured skip intervals work from the player. Closing it returns to the previous screen with mini player controls.
- [x] Book speed starts at 1× and is remembered independently. Use the standard player with Smart Speed off for books. Return to the episode at its saved place with the previous podcast speed and effects.
- [x] Keep lock-screen metadata, position, speed, transport controls and interruption recovery correct while JavaScript is suspended. Paused playback stays paused after an interruption.
- [x] Suppress podcast prefetch, dequeue and advancement during book playback. Remote Next, a failed load, a natural end and stale player callbacks leave the queue untouched. Normal podcast advancement works again after returning to an episode.
- [x] Show unsupported, unavailable and expired-session states with the appropriate retry or reconnect action. Disconnect or sign-out stops book playback and clears private player details without disrupting an active podcast.
- [x] Test Library → book → mini player → podcast through the complete app. Exercise native remote controls, route loss, interruption, end, failure and rapid switching with a nonempty queue. Retain regression coverage for episodes, downloads, previews and podcast effects.

## Comments

### Implementation and verification, 2026-12-12

Implemented for the integration run on top of tickets 01 and 02. Checkmarks cover the implementation and synthetic tests. Apple runtime and device checks remain separate.

- Opening a supported recording sends its public catalog metadata and independent speed to native audio. Swift resolves the opaque ID through the existing shelf. The standard engine plays the book with both podcast effects off. Returning to an episode restores its speed and effects. The podcast queue remains available for that return.
- The player reports absolute seconds, duration and the last completed book seek. `QueuePlayer.onBookChange` exposes position, completed seek and natural end events while JavaScript is suspended. Ticket 04 owns durable book listening state, checkpoints and resume. Ticket 05 owns chapters.
- Complete-app tests use the iPhone assembly with fake device, bridge and data API. They cover Library and mini player navigation, playback controls, episode restoration, a replacement page, switching with commands in flight, queue order, failed playback, reconnect, disconnect and sign-out.
- Swift tests drive the production queue player, engine coordinator and episode change store with a controlled playback engine and stand-ins for iOS services. They exercise remote transport, interruption recovery, route loss, failed and superseded seeks, stale callbacks, failure during load, prefetch cancellation and natural end. A failing disconnect test caught the next podcast inheriting the book speed. A seek to zero while resolving a stream also exposed a start that could remain stuck.
- Node 24.24.0 passed `npm run check` (lint, client and backend type checks, 1,000 tests across 70 files) and `npm run sync:iphone` (production client build and Capacitor sync). `git diff --check` passed.
- Swift 6.1.2 on Linux parsed the changed Swift sources. A temporary SwiftPM harness passed 85 XCTest cases, including all seven new queue-player tests and the existing queue, position, interruption and Now Playing suites. The harness omitted Apple-only imports, substituted unavailable asset and observer types, and used the catalog projection and lock-screen rate function from production. The Xcode project parsed with QueuePlayer in both targets and QueuePlayerTests in AppTests only.
- Unrun locally on Linux were Xcode compilation, the complete macOS Swift suite, real AVFoundation playback and physical iPhone checks. No live services, owner credentials, private media or release builds were used.
