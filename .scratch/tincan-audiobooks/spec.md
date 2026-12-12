# TinCan audiobooks

Status: ready-for-agent

## Problem Statement

The owner keeps audiobooks on Thor and listens to podcasts in TinCan. TinCan has no way to open a book, jump between its chapters or remember where the owner stopped. A single book can be fourteen hours long. Losing a place, having to download the entire file for a short listen, or starting the next queued podcast at the end of a book would make switching inconvenient.

## Solution

Add **Audiobooks** to Library in the **iPhone app**. Connect once to the owner's Audiobookshelf library on Thor. Stream a book directly from Thor, control it from Now Playing or the lock screen, and return to the same place after listening to a podcast.

TinCan remembers each book's **listening state** on the phone and syncs it through the existing AWS account. Audiobookshelf supplies the catalog, artwork, chapters and audio. The owner's podcast queue, subscriptions and podcast settings stay intact.

## User Stories

### Connect and browse

1. As the owner, I want to connect Audiobookshelf in TinCan Settings, so that I can use my existing library without uploading my books again.
2. As the owner, I want to use a listener account with access to the chosen library, so that TinCan needs no server administration rights.
3. As the owner, I want the connection to survive an ordinary relaunch, so that I can start listening without signing in each time.
4. As the owner, I want to disconnect Audiobookshelf independently of TinCan, so that I can remove book access and keep listening to podcasts.
5. As a listener, I want to find Audiobooks alongside Podcasts and In Progress, so that I can keep using the five familiar tabs.
6. As a listener, I want a fresh launch to open Latest and a restored session to reopen my previous view, so that adding books preserves my usual routine.
7. As a listener, I want to recognize each book by cover, title, author and duration, so that I can choose the right recording.
8. As a listener, I want books added to the connected library to appear after refresh, so that I can manage the collection on Thor.
9. As a listener, I want to distinguish an empty library, a missing connection and an unavailable server, so that I know whether to add a book, connect or retry.
10. As a listener, I want to see cached titles and saved places during an outage, so that I can check where I stopped even when streaming is unavailable.

### Listen and navigate

11. As a listener, I want to resume my most recent unfinished book from Library in one tap, so that I can continue without searching.
12. As a listener, I want to see all unfinished books clearly labeled in In Progress, so that I can alternate between books and episodes.
13. As a listener, I want tapping a cover to open the book paused at my place, so that I decide when audio starts.
14. As a listener, I want to stream single-file M4B, AAC M4A and MP3 books, so that I can use the recordings I already have.
15. As a listener, I want playback to start before the whole file arrives, so that I can listen on cellular without downloading hundreds of megabytes first.
16. As a listener, I want the mini player and Now Playing to identify the book and current chapter, so that I can recognize what is loaded while browsing.
17. As a listener, I want a list of chapters with start times, lengths and the current chapter highlighted, so that I can jump directly to a particular section.
18. As a listener, I want descriptive chapter titles when present and readable numbers otherwise, so that even a book with purely numeric markers is easy to navigate.
19. As a listener, I want to scrub within a chapter and see its elapsed and remaining time, so that I can find a sentence precisely.
20. As a listener, I want to see the percentage and time remaining for the whole recording, so that I can distinguish finishing a chapter from finishing the book.
21. As a listener, I want to seek across a book without chapters, so that missing metadata does not prevent listening.
22. As a listener, I want to use my familiar skip intervals and choose a separate book speed, so that changing the pace of narration leaves podcasts alone.
23. As a listener, I want lock-screen playback, skipping and interruption handling, so that I can listen with the phone in my pocket.
24. As a listener, I want a network change or expired session to recover at the same point when possible, so that a long listen can continue uninterrupted.

### Keep my place

25. As a listener, I want each book to remember my exact position, so that moving back a few minutes is respected when I resume.
26. As a listener, I want my place saved periodically and when I pause, seek or switch items, so that an interruption costs as little listening time as possible.
27. As a listener, I want TinCan to keep saving while the screen is locked, so that my place reflects what I heard in the background.
28. As a listener, I want unsent listening changes to survive a restart and sync on reconnect, so that a temporary AWS outage does not erase my place.
29. As a listener, I want a reinstalled app to recover my last synced position after reconnecting, so that I can continue with the same edition.
30. As a listener, I want a delayed save to respect a more recent listening change, so that reconnecting a device cannot rewind another session unexpectedly.
31. As a listener, I want a finished book to leave In Progress and offer Replay, so that I can distinguish finished and unfinished recordings.
32. As a listener, I want my podcast queue to keep its order while I listen to a book, so that finishing, skipping or failing to load a book never starts a podcast.
33. As a listener, I want to return to the episode I left at its saved position and speed, so that switching media is reversible.
34. As the owner, I want credentials and private stream addresses excluded from the playback log, so that I can share diagnostics safely.

## Implementation Decisions

### Ownership and connection

- Follow ADRs 2 and 3. The iPhone app remains the only client. React renders the screens. TinCan's Swift audio plugin owns playback and everything required while JavaScript is suspended.
- Add an Audiobookshelf connection to Settings and an entry point from the unconnected shelf. Use the server's HTTPS address and standard app login with a library-restricted listener. Keep the TinCan sign-in separate. The temporary API key used for the pilot is never shipped or required by the app.
- Handle credential entry and renewal natively. Store refresh credentials in iOS Keychain with access suitable for locked playback after first unlock. Keep credentials out of React state, URLs, persistent UI snapshots, AWS records and the playback log. Send authorization only to the configured HTTPS origin, including on artwork and range requests. Reject redirects that would disclose credentials.
- On disconnect, save the loaded book's place, stop its stream, cancel outstanding book requests, discard cached private catalog data and clear the Audiobookshelf session. Keep saved listening state for reconnection. TinCan sign-out also clears book access and prevents pending changes from being applied under another account.
- Read the selected Audiobookshelf book library, including all result pages, through the existing services and native bridge. Refresh on connection and on request. Show only linked library items. No filesystem browsing, server administration or file edits from TinCan.

### Identity and listening state

- Represent a book independently of a podcast or episode. Use a stable, opaque TinCan book ID reproducible from the configured source identity and the Audiobookshelf item ID after reinstall. Exclude credentials, playback addresses, mutable titles and local paths from identity. Distinguish editions. A later source migration must explicitly preserve the mapping after checking the recording and timeline.
- Keep catalog metadata and artwork in a device cache scoped to the connection. Keep TinCan as the authority for book listening state. Reading and streaming a book must not depend on Audiobookshelf listening sessions or write to Audiobookshelf listening history.
- Add a separate authenticated book listening state record through Amplify, AppSync and DynamoDB. Its business fields are book ID, absolute position in recorded seconds, finished flag and the device time of the listening change. Derive chapter, percentage and time remaining from the recording. Keep audio and the catalog on Thor.
- Swift durably records the current place every 60 seconds during playback and immediately on pause, completed seek, interruption, backgrounding, item switch and natural end. A failed or superseded seek must not save an unheard target. A loaded item that has never been played or deliberately sought must not overwrite an existing place with zero.
- Use TinCan's durable pending listening changes. The phone can record a change without AWS or JavaScript. Reconcile when the app can sync again, including after relaunch. Retain unacknowledged changes and send them in order per book. A stale response cannot replace a newer pending change.
- Apply ADR 1 per book. Compare the device's change time with the stored change time using a conditional write. Accept a change when the stored time is absent or no later. Return the winning state on conflict. A deliberate rewind can win. The furthest position and the server arrival time do not decide. Restore the latest synced place after reinstall once the same library is connected. An unsynced local change cannot survive deletion of the app.

### Library and player

- Keep the existing five bottom tabs and fresh-launch Latest default. Order the Library segments as Podcasts, Audiobooks, In Progress. Preserve valid screen restoration and existing fallbacks. Keep subscription and category actions in Podcasts.
- Show the most recently changed unfinished book under Continue listening. Show other books in a cover grid with title, author and duration or remaining time. Include started, unfinished books in In Progress, labeled separately from episodes. Hide an empty Continue listening section. Use readable placeholders for missing artwork.
- Opening a different book saves and pauses the outgoing item, then loads the selected book paused. Resume starts playback directly. Reopening the loaded book preserves its playback state. When the network is unavailable, keep cached places visible and offer Retry. Distinguish reconnection, empty catalog, unsupported recording and unavailable source. No failed load may mark a book finished or reset its place.
- Reuse the mini player, Now Playing, chapter list, skip settings, speed control and lock-screen integration. Show author, book title and artwork, with chapter context when available. Replace episode-specific show notes and queue actions with book details and chapters. Remember a separate book speed, initially 1×. Use the standard AVQueuePlayer engine for books with Smart Speed off. Preserve podcast preferences on return.
- Prefer valid catalog chapters, then embedded chapters read by the native player. Keep finite, ordered, distinct starts inside the recording and preserve short opening markers. Display meaningful titles as supplied. Number blank or numeric labels by chapter order. A chapter ends at the next start or the book's duration. Before a first nonzero marker, keep the opening audio reachable.
- Scrubbing uses chapter-relative time when a chapter is active and whole-book time otherwise. Convert every target to absolute seconds, clamp it to the recording and preserve paused or playing state. Chapter jumps, forward and back skips can cross chapters. With no usable chapters, hide chapter controls. Whole-book percentage and remaining recorded time remain visible at every speed.
- While a book owns the player, suppress podcast prefetch, dequeue and automatic advancement, including on failure and remote Next. Chapter controls can only navigate the book. Ignore stale completions from previously loaded items. Natural completion stops playback, marks the book finished and offers Replay. Replay starts at zero and clears finished state. Leave episode listening state, queue order, downloads, previews, Latest and feed refresh behavior unchanged.

### Audio delivery

- Support unprotected single-file M4B and M4A with AAC audio, plus MP3. Use the catalog's direct track resource. Request only the needed bytes over authenticated HTTPS. Avoid creating a server playback session for simple reads.
- Supply AVFoundation's requested data and content information through a native resource loader. Validate partial responses against the requested offset, byte count and recording length. Cancel obsolete reads on seek or switch. Avoid full-file fallback on a range request, unbounded buffering and permanent storage of streamed audio.
- On expired access, coordinate a single native renewal for concurrent reads and retry each still-needed range once from its required offset. If renewal fails, preserve the place and prompt for reconnection. Recover network interruptions without starting another item. Record sanitized diagnostics sufficient to distinguish authorization, network, invalid range and decoding failures.

## Testing Decisions

Test externally observable behavior through TinCan's existing boundaries. Assert what the listener sees and hears, what the server returns, which bytes the player receives and which state survives a restart. Avoid assertions about private methods, component trees or the order of incidental callbacks.

1. **App tests.** Drive the complete app through Testing Library with the existing iPhone service assembly, fake native bridge, fake device and fake data API. Follow the Library, iPhone listening, chapters, background restoration, preview and queue tests. Cover pairing states, refresh, missing covers, all Library segments, chapter-relative seeking, fallback without chapters, mini player, independent speed, finish and replay. Switch episode → book → episode and confirm both positions, podcast settings and queue order. Rebuild the app over surviving device state to test relaunch and pending changes.
2. **Swift tests.** Extend the existing audio, HTTP byte source, chapter reader, stored changes, interruption, lock-screen and queue tests on macOS. Use synthetic audio and controlled HTTP responses. Cover all three formats, distant and cancelled seeks, invalid ranges, authorization failures, renewal during concurrent reads, connection loss, interruption recovery, stale callbacks, credential redaction and saving with JavaScript suspended. Check a 60-second checkpoint and immediate saves independently. Exercise remote Next, failures and natural end with a nonempty podcast queue.
3. **AWS and synchronization tests.** Exercise the authenticated data API contract following the existing episode listening state and conditional-write behavior. Verify first save, competing creates, ordered retries, older changes arriving late, equal timestamps, a newer rewind, separate books, isolation from episodes and recovery from a fresh device. Test offline replay through the app. Verify authorization and actual conditional writes against a disposable Amplify sandbox with synthetic records before release. Keep automated fixture tests independent of live services.
4. **Physical iPhone acceptance.** Start *Speaker for the Dead* on cellular without a full download. Confirm all 20 chapters, jump to hour 14, seek back, lock the phone and keep listening across a checkpoint. Exercise lock-screen controls, interruption, network switching and session renewal while locked. Pause, terminate and reopen. Resume within two seconds of the last saved position. Switch back to a podcast and verify its place, speed and queue. Use short test recordings for completion, Replay, M4A and MP3. Record the build, device results and any unrun checks separately.

Run the existing client, backend, build and Swift regression suites. Use generated or redistributable fixtures in the repository. Keep real recordings, artwork, account identifiers and credentials out of version control.

## Out of Scope

- Hosting audio on AWS, routing audio through the TinCan backend, or building an S3 fallback in this release.
- DRM playback, multi-file or multi-disc assembly, transcoding, server file management, automatic imports from Thor's filesystem and bulk migration.
- Offline audiobook downloads, bookmarks, sleep timers, book queues, Smart Speed for books and two-way listening history synchronization with Audiobookshelf.
- A new client, changes to the retired web app or changes to podcast feed processing.

## Further Notes

**Verified on Thor.** The owner installed Audiobookshelf and confirmed that the hard-linked unabridged *Speaker for the Dead* appeared in the library. The original checksum remained unchanged. Both names refer to one file, so an in-place tag edit would affect the original. The recording is 404,173,119 bytes, about 14h 9m, with AAC-LC audio, a cover and 20 numbered chapters. Preserve the roughly ten-second opening chapter.

**Verified over HTTPS.** Audiobookshelf denied anonymous audio access with HTTP 401. Authenticated requests returned HTTP 206 and the requested audio ranges. The three ranges totaled 14 MiB. Their bytes matched the original, and decoded samples at 0, 7 and 14 hours matched the full recording. The Audiobookshelf listening position stayed unchanged. These checks used a temporary API key. The production login flow, locked playback, session renewal and TinCan listening state sync still require the tests above.

**Design reference.** The local interactive mockups illustrate Library, Now Playing and the chapter list in both themes. Their three-book shelf and listening position are examples. Only the pilot book was added to Audiobookshelf. The mockups contain private artwork and stay local.

**Fallback.** If testing isolates a delivery limitation on Thor, reconsider private S3 delivery separately. Preserve the book ID and verify the edition and timeline before moving any saved place. A decoding problem should be investigated against the recording first.
