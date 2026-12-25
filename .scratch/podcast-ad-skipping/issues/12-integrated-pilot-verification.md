# 12: Integrated pilot verification

**What to build:** Verify the owner-only pilot with automated fixtures and document the release safeguards. Keep other testers on ordinary playback.

**Blocked by:** 07 Offline processed downloads, 09 Smart Speed and Voice Boost integration, 10 Undo Skip and manual seeking, 11 Worker reliability and usage controls

**Status:** done

- [x] Run the end-to-end fixture suite from scheduled discovery through delivery and playback. Include differing recordings of equal duration, a host read, editorial brand mentions, adjacent commercials and a no-ad episode.
- [x] Verify account separation with isolated test identities, including shared shows, delayed downloads, denied grants, eligibility revocation and ordinary fallback. Do not disturb another tester’s Library or require switching the owner’s live account.
- [x] Record evidence for missed ads, editorial loss, timing errors, buffering, processing time and usage separately. Block any skip that loses speech. Report unverified cases explicitly and demonstrate rollback without a new build.
- [x] Keep the feature restricted to the owner. Document the operating procedure and pilot outcome without committing private recordings, credentials or feed URLs.

## Comments

**Hold daily use.** The [operating guide and listening key](../../../scripts/adSkipping/PILOT.md) describe the repeatable cases, separate measurements, rollback and device prerequisites. The automated checks used no live Listener, feed, model service, timer, deployment or release.

- On 2026-12-24 the local schedule suite passed 18 cases and disposable storage passed five. Two 18-second synthetic MP3s shared a size but had different digests. The authorized ranges reconstructed both originals. Four scripted spots produced three breaks, with zero missed scripted ads, lost editorial samples or timing errors. The entire alternate review remained audible in the reference render. This does not measure real-model recognition.
- Both isolated Libraries followed the same show and had separate excluded subscriptions. The other identity could not obtain a grant, even with the owner's pin. Disabling the disposable gate stopped new work and grants, including renewals, without a build. Web tests cover refresh, stale eligibility and ordinary controls. A Linux Swift check covered delayed files, rejection of a same-size substitution, intact ordinary audio, prepared ranges, offline restore and exact PCM retention with Apple-only dependencies substituted.
- Local lint, typecheck, build and Capacitor sync passed. The web and backend suite passed 1,718 tests with one skipped. The focused rerun passed all 73. Apple decoding and the sample-buffer engine were checked in macOS CI below.
- Combined review corrections, 2026-12-24. Disposable worker 18/18 and storage 6/6 passed, including fractional spot edges, prolonged throttling and denial during a gate outage. The local check passed 1,722 tests with one skipped, and the iPhone build and sync passed. A temporary Linux harness passed 150 queue, routing and download cases plus three PCM reader cases. It used Swift Crypto, substituted Linux metadata and omitted Apple framework cases. The delayed-range engine test runs on macOS.
- Final automated verification on 2026-12-24 at `62f5d4b` in [PR #287](https://github.com/BrandonTRamos/Podcasts/pull/287). All six CI checks passed. Swift passed 514 tests including both pilot cases. The worker passed 21 and storage passed six. Vitest passed 1,708 in CI with 16 skipped. Another 15 media tests passed locally.
- Owner decision on 2026-12-24. Ticket 12 closes with automated verification. Release from `main` with the pilot disabled, wait for the production schema and corresponding TestFlight build, then activate only for the owner's scoped test. The unchecked device criterion moved to [post-release iPhone listening](../../podcast-ad-skipping-post-release/issues/01-owner-iphone-listening.md), outside the 12 implementation tickets. No physical listening or device buffering was measured. Daily use stays off pending the owner's evaluation.
