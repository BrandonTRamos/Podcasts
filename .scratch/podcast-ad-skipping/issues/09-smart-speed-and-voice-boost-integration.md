# 09: Smart Speed and Voice Boost integration

**What to build:** Keep transitions smooth at the Listener’s chosen playback speed with Smart Speed and Voice Boost independently enabled or disabled.

**Blocked by:** 08 Automatic ad skipping

**Status:** ready-for-agent

- [ ] Map retained audio to original media time through silence trimming and rate changes. Preserve Voice Boost and keep ad time out of Smart Speed savings.
- [ ] Prepare continuous output across breaks without clipping speech. Invalidate stale transitions on effect or rate changes, interruptions and engine handoffs. Fall back to uninterrupted ordinary playback when a safe skip cannot be made.
- [ ] Automate native output tests at 1×, a faster speed and the maximum supported rate, including changes near a break, both engine routes and all effect combinations.
- [ ] Verify retained speech markers play once in order, prepared transitions add no audible gap, progress stays aligned after repeated cuts and unsupported sources remain playable.
