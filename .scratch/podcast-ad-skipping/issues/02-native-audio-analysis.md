# 02: Native audio analysis

**What to build:** Analyze a complete local episode with GPT-6.3 Astra and return reviewable ad candidates on the original recording timeline, without needing the worker or AWS.

**Blocked by:** None (can start immediately)

**Status:** done

- [x] Check Codex ChatGPT authentication and native audio support before processing. Fail clearly when unavailable and never switch to paid API usage. Treat audio as untrusted data and disable model tools.
- [x] Preserve the source bytes, measure duration and identify the recording by digest. Analyze overlapping compressed clips with full coverage, including the final partial window.
- [x] Return source-relative times, category, confidence, evidence and analysis version. Reconcile overlap and partial reads without duplicating a break. Distinguish a complete zero-ad result from missing coverage or malformed output.
- [x] Automate recorded-response tests for chunk boundaries, duplicate ads, invalid intervals, incomplete analysis and editorial brand mentions. Smoke-test a known, approved audio clip without committing real recordings or credentials.

## Verification

The standalone entry point is `analyzeEpisode(localPath)` in [analysis.ts](../../../scripts/adSkipping/analysis.ts). It requires FFmpeg with libmp3lame and a local Codex app-server with ChatGPT login, native audio and isolated tool support. It sends compressed audio to OpenAI. Call it only for approved recordings. Its candidates are for review and boundary refinement in ticket 04.

On 2026-12-24, Codex 0.180.0 with GPT-6.3 Astra and ChatGPT login analyzed a 17.85-second FFmpeg Flite clip about gardening with a fictional sponsor and discount code. Both runs identified one sponsor read starting at 5.68 seconds, ending at 14.25 and 14.32 seconds respectively. The second structured response is in the regression tests. No recording or credential is included.
