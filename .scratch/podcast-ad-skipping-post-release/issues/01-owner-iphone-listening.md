# 01: Owner iPhone listening after release

**What to verify:** Evaluate the owner-only pilot on the owner's iPhone before considering daily use. Follow the [listening procedure and rollback guide](../../../scripts/adSkipping/PILOT.md#before-a-phone-session).

**Blocked by:** Deployment of the merged `main` schema with the pilot disabled, owner access to the matching TestFlight build and verified owner-only activation for this check.

**Status:** ready-for-human

- [ ] Exercise streaming and offline downloads on a physical iPhone, including Bluetooth, screen lock, interruptions, variable rates, both audio effects, Undo, manual seeking, resume and queue transitions. Check for clicks, gaps and clipped speech.
- [ ] Compare the same prepared recording with skipping off and on. Record missed ads, editorial loss, timing, buffering and any untested cases separately. Stop on speech loss or failed account isolation.
- [ ] End the scoped session, disable the gate and confirm the timer remains off. Record the owner's evaluation before any decision about daily use.

## Comments

- On 2026-12-24 the owner moved physical listening out of [ticket 12](../../podcast-ad-skipping/issues/12-integrated-pilot-verification.md). This separate follow-up has no device results yet.
- Verify the deployed commit and build first. Obtain the owner's approval for external analysis of each show. Keep the current login and existing downloads intact. Follow [phone checks](../../../docs/iphone/phone-checks.md) and [owner guidance](../../../docs/agents/issue-tracker.md#guiding-the-owner). Give one action per message and wait for the reply. For a timed or offline sequence, give one short list to read first.
- Record sanitized observations here before checking any device criterion. Leave missing evidence open. Keep the daily pilot off until the owner evaluates the results and approves daily use.
- 2026-12-25, build 88.1, verified download. Three skips ran across 2740.4–2894.2 seconds. The owner heard fragments in the two gaps.
- 2026-12-25, build 108 (`5941394`), speaker at 1.15× with Smart Speed and Voice Boost. Launch reported the download lost. The reason was not recorded. The fallback stream had seven intervals and skipping enabled. A deep resume and manual seeks left the decoder at an estimated position. Playback from 2672 seconds crossed the break without a cut and reached 2748.8 seconds with no recorded underrun, flush or fallback to the standard engine. Grouped playback on a verified download remains untested on this build.
