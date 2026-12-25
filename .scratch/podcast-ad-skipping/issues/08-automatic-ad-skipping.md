# 08: Automatic ad skipping

**What to build:** Skip verified breaks in native iPhone playback at normal speed with Smart Speed off, including when the phone locks. Use controlled prepared recordings.

**Blocked by:** 06 Streaming processed episodes

**Status:** done

- [x] Honor eligibility, the Listener preference and the pinned source identity. Use original media time and prepare post-break audio ahead of playback. Do not rely on foreground UI timers.
- [x] Handle opening ads before audible playback, natural entry, automatic resume inside a break, consecutive ads and trailing breaks. Keep playing if a safe transition cannot be prepared.
- [x] Invalidate pending work on seek, interruption, track change or disable. Preserve Chapters, show-note seeking and source-time progress. A trailing skip finishes once and respects Manual queue and Sequential playback semantics.
- [x] Expose the actual skipped interval and episode identity for recovery. Automate output-marker and queue tests for streaming, local fixtures, lock-screen operation, failed preparation and changes to the next item.

## Comments

- Implemented for the integration branch. The integration pull request delivers the feature to main. Ticket 07 supplies verified local copies, 09 covers Smart Speed and other playback settings, 10 owns manual overrides and Undo, and [post-release iPhone listening](../../podcast-ad-skipping-post-release/issues/01-owner-iphone-listening.md) covers physical verification.
- At 1× with Smart Speed off, the sample-buffer engine prepares audio from the pinned recording and keeps source timestamps. If the next speech cannot be prepared safely, it plays the unedited break. The renderer reports actual skips to `QueuePlayer.onAdSkipped` before normal end handling.
- Local verification passed lint, typecheck, the web and backend suite (1,715 passed, one skipped), build and Capacitor sync. A temporary Linux Swift harness ran four queue cases and two engine cases 20 times with synthetic PCM, fake hardware and Apple-only frameworks replaced. Separate marker checks covered a stalled source, nine chunk sizes and fractional adjacent breaks.
- The full AppTests scheme, AVFoundation decoding and unsigned iOS build require macOS. The committed output tests use a synthetic local file and the prepared MP3 range transport. No live recordings, device sessions, releases or production changes were used.
