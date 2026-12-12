# 02: Stream audiobooks directly from Thor

**What to build:** Prove the iPhone app can play, seek and recover an authenticated book stream using the selected catalog item. Demonstrate this through the native playback interface with controlled recordings. Ticket 03 connects this behavior to TinCan's shared player.

**Blocked by:** 01: Connect Audiobookshelf and browse the library

**Status:** done

**Spec stories:** 14, 15, 24, 34.

- [x] Resolve a selected single-file M4B or M4A containing AAC, or an MP3, to its direct track. Start decoding before the entire recording arrives. Report unsupported recordings clearly, including protected or multi-file items. Leave Audiobookshelf listening history unchanged.
- [x] Use the standard native player with an authenticated AVFoundation resource loader. Supply the correct media type, recording length and requested bytes over HTTPS. Neither AWS nor a running JavaScript context is needed to deliver audio.
- [x] Check partial response status, offsets, lengths and total size. Reject inconsistent ranges and unexpected whole-file responses to range requests without consuming the entire body. Keep buffering bounded and leave no permanent audio copy.
- [x] Seek near the end and back without fetching the intervening audio. Cancel obsolete reads after another seek, item switch or disconnect. An old response cannot feed a new request.
- [x] Concurrent expired reads share one native session renewal. Retry each outstanding range once at its required offset. Handle terminal authorization failure with a reconnect result. Recover network changes at the same point where possible and preserve the position on failure.
- [x] Send authorization only to the configured HTTPS origin. Reject credential-leaking redirects. Distinguish authorization, range, network and decoding failures in the playback log without revealing credentials or private addresses.
- [x] Exercise the production playback interface in Swift with synthetic M4B, M4A and MP3 recordings and controlled HTTP responses. Verify actual decoded samples after distant seeks, cancellation, interrupted transfers, malformed ranges, concurrent renewal and failed renewal. Keep credentials and the owner's files out of automated tests.

## Comments

### Implementation and verification, 2026-12-12

Implemented on the ticket branch for the integration run. Checkmarks describe the implementation and tests supplied. Apple runtime verification is pending.

- Resolve a native shelf ID with `Audiobookshelf.stream(id:)` and pass the result to `PlaybackEngineSource(book:)`. The standard player uses a per-item resource loader. The catalog caches the validated direct file ID and byte length. Catalogs from before this change need a refresh to populate those fields. Shared player controls and the Library action belong to ticket 03.
- Audio reads use ephemeral HTTPS requests of at most 256 KiB, reject redirects and validate partial headers before accepting the body. Interrupted reads can retry once from the first missing byte. Expired reads share native renewal and can each replay once. Only fixed diagnostic categories reach the player log.
- Added macOS tests using the production queue engine, a PCM processing tap and controlled URLSession responses. Synthetic ten-minute recordings change pitch near the end. The server withholds the middle of the file. Tests cover replacement, superseded seeks, expiry, interrupted delivery, error reporting and preservation of the requested starting position. M4B and M4A use AAC in an MPEG-4 audio container. The MP3 uses generated 1.2-second tiles.
- Passed locally on Node 24.24.0: `npm run check` (lint, type checks, 992 tests in 70 files) and `npm run sync:iphone`. The Xcode project parsed with the standard engine, observers and book loader in both targets and both new suites in AppTests.
- Linux Swift 6.1.2 parsed the changed sources. A temporary SwiftPM harness ran 16 XCTest cases (7 existing shelf tests and 9 new catalog, routing and HTTP tests) using FoundationNetworking, Swift Crypto in place of CryptoKit and the portable source and routing declarations from the player. The late 401 test caught a second attempt after terminal renewal rejection and passed after the fix.
- Separate Linux experiment: fetched five 256 KiB ranges through the Swift stream for each synthetic ten-minute M4B, M4A and MP3. FFmpeg with fast seeking decoded half-second windows at 0, 578 and 5 seconds from sparse files. All nine matched the full-file PCM byte for byte. Default FFmpeg MP3 seeking initially failed across the missing middle. This experiment exercises byte delivery and an independent decoder.
- Unrun locally: Xcode iOS compilation, macOS AVFoundation playback and full Swift suite, physical iPhone checks and live services. No owner media, credentials, production requests or release builds were used.

### macOS Swift test follow-up, 2026-12-12

[Swift job 150796733032](https://github.com/BrandonTRamos/Podcasts/actions/runs/49025430030/job/150796733032) passed the three decoded playback tests. Four assertions failed after the range fixture timed out. The recovery test also failed when its retry triggered another connection loss.

- The HTTP 200 fixture had sent only headers without a media type. It now declares audio and sends 4 KiB of 32 KiB, then withholds the rest. The playback test requires the transfer to stop, the range diagnostic to appear and the paused position to remain at 42 seconds. In a Linux stream check, returning the cancel disposition alone reported the error but left the fixture running. Explicitly cancelling rejected tasks passed that check.
- A one-byte URLProtocol response followed immediately by failure can lose that byte before delivery. A test URLSession delegate now forwards the prefix before reporting connection loss. The test checks both request offsets, the assembled bytes and the one-retry limit. A separate test loses the connection before any bytes and expects the original offset. The production session remains ephemeral with a serial delegate queue.
- Passed Swift 6.1.2 syntax parsing and ten consecutive runs of 18 Linux XCTest cases, including a temporary unfinished-200 stream check. The harness used the earlier portability substitutions and called FoundationNetworking's required delegate methods directly. Forcing the retry back to byte 5 in the harness failed the expected byte-6 assertion in both partial-transfer scenarios. Restoring the implementation passed.
- Passed Node 24.24.0 `npm run check` (992 tests in 70 files), Xcode project parsing and `git diff --check`. Integration commit `992bd08` was already included. The updated macOS AVFoundation tests and unsigned iOS compile require CI. No physical device or live server checks.
