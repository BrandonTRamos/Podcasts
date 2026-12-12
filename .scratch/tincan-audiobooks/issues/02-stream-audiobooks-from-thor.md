# 02: Stream audiobooks directly from Thor

**What to build:** Prove the iPhone app can play, seek and recover an authenticated book stream using the selected catalog item. Demonstrate this through the native playback interface with controlled recordings. Ticket 03 connects this behavior to TinCan's shared player.

**Blocked by:** 01: Connect Audiobookshelf and browse the library

**Status:** ready-for-agent

**Spec stories:** 14, 15, 24, 34.

- [ ] Resolve a selected single-file M4B or M4A containing AAC, or an MP3, to its direct track. Start decoding before the entire recording arrives. Report unsupported recordings clearly, including protected or multi-file items. Leave Audiobookshelf listening history unchanged.
- [ ] Use the standard native player with an authenticated AVFoundation resource loader. Supply the correct media type, recording length and requested bytes over HTTPS. Neither AWS nor a running JavaScript context is needed to deliver audio.
- [ ] Check partial response status, offsets, lengths and total size. Reject inconsistent ranges and unexpected whole-file responses to range requests without consuming the entire body. Keep buffering bounded and leave no permanent audio copy.
- [ ] Seek near the end and back without fetching the intervening audio. Cancel obsolete reads after another seek, item switch or disconnect. An old response cannot feed a new request.
- [ ] Concurrent expired reads share one native session renewal. Retry each outstanding range once at its required offset. Handle terminal authorization failure with a reconnect result. Recover network changes at the same point where possible and preserve the position on failure.
- [ ] Send authorization only to the configured HTTPS origin. Reject credential-leaking redirects. Distinguish authorization, range, network and decoding failures in the playback log without revealing credentials or private addresses.
- [ ] Exercise the production playback interface in Swift with synthetic M4B, M4A and MP3 recordings and controlled HTTP responses. Verify actual decoded samples after distant seeks, cancellation, interrupted transfers, malformed ranges, concurrent renewal and failed renewal. Keep credentials and the owner's files out of automated tests.
