# 12: Integrated pilot verification

**What to build:** Demonstrate the complete owner-only pilot on the owner’s iPhone and document whether it is safe for daily use. Keep other testers on ordinary playback.

**Blocked by:** 07 Offline processed downloads, 09 Smart Speed and Voice Boost integration, 10 Undo Skip and manual seeking, 11 Worker reliability and usage controls

**Status:** ready-for-agent

- [ ] Run the end-to-end fixture suite from scheduled discovery through delivery and playback. Include differing recordings of equal duration, a host read, editorial brand mentions, adjacent commercials and a no-ad episode.
- [ ] Exercise streaming and offline downloads on a physical iPhone, including Bluetooth, screen lock, interruptions, variable rates, both audio effects, Undo, manual seeking, resume and queue transitions. Check for clicks, gaps and clipped speech.
- [ ] Verify account separation with isolated test identities, including shared shows, delayed downloads, denied grants, eligibility revocation and ordinary fallback. Do not disturb another tester’s Library or require switching the owner’s live account.
- [ ] Record evidence for missed ads, editorial loss, timing errors, buffering, processing time and usage separately. Block any skip that loses speech. Report unverified cases explicitly and demonstrate rollback without a new build.
- [ ] Keep the feature restricted to the owner. Document the operating procedure and pilot outcome without committing private recordings, credentials or feed URLs.
