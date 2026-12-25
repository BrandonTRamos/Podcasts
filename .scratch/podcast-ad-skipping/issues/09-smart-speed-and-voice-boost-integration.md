# 09: Smart Speed and Voice Boost integration

**What to build:** Keep transitions smooth at the Listener’s chosen playback speed with Smart Speed and Voice Boost independently enabled or disabled.

**Blocked by:** 08 Automatic ad skipping

**Status:** done

- [x] Map retained audio to original media time through silence trimming and rate changes. Preserve Voice Boost and keep ad time out of Smart Speed savings.
- [x] Prepare continuous output across breaks without clipping speech. Invalidate stale transitions on effect or rate changes, interruptions and engine handoffs. Fall back to uninterrupted ordinary playback when a safe skip cannot be made.
- [x] Automate native output tests at 1×, a faster speed and the maximum supported rate, including changes near a break, both engine routes and all effect combinations.
- [x] Verify retained speech markers play once in order, prepared transitions add no audible gap, progress stays aligned after repeated cuts and unsupported sources remain playable.

## Comments

- Implemented for the integration branch. Delivery to main depends on the integration pull request. Manual overrides and Undo belong to 10. Ticket 12 covers automated pilot verification. Physical listening is tracked in [post-release iPhone listening](../../podcast-ad-skipping-post-release/issues/01-owner-iphone-listening.md).
- Both verified local copies and pinned streams now skip with either effect enabled or disabled. Prepared transitions flush the last partial speech window, preserve source offsets and count rendered silence savings separately. Rate and effect changes rebuild future output. A skip already rendered survives a settings change while its callback is queued.
- AppTests cover 1×, 1.5× and 3× across all four effect combinations. The sample-buffer tests inspect PCM, timestamps and source progress. Standard fallback tests inspect the AVQueuePlayer rate and render its asset and actual audio mix offline, including the unedited break.
- Linux verification passed lint, typecheck, 1,715 web and backend tests (one skipped), build, Capacitor sync and Swift parsing. Seven focused cases passed ten runs in a temporary Swift harness with synthetic PCM and the fixture MP3 decoded by FFmpeg. It substituted the Apple frameworks, DSP, network and renderer. The full AppTests scheme, actual Apple decoding and effects, standard fallback mix and unsigned iOS build require macOS. No device or production changes.
