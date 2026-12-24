# 08: Automatic ad skipping

**What to build:** Skip verified breaks in native iPhone playback at normal speed with Smart Speed off, including when the phone locks. Use controlled prepared recordings.

**Blocked by:** 06 Streaming processed episodes

**Status:** ready-for-agent

- [ ] Honor eligibility, the Listener preference and the pinned source identity. Use original media time and prepare post-break audio ahead of playback. Do not rely on foreground UI timers.
- [ ] Handle opening ads before audible playback, natural entry, automatic resume inside a break, consecutive ads and trailing breaks. Keep playing if a safe transition cannot be prepared.
- [ ] Invalidate pending work on seek, interruption, track change or disable. Preserve Chapters, show-note seeking and source-time progress. A trailing skip finishes once and respects Manual queue and Sequential playback semantics.
- [ ] Expose the actual skipped interval and episode identity for recovery. Automate output-marker and queue tests for streaming, local fixtures, lock-screen operation, failed preparation and changes to the next item.
