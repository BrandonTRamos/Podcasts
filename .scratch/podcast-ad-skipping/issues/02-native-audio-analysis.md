# 02: Native audio analysis

**What to build:** Analyze a complete local episode with GPT-6.3 Astra and return reviewable ad candidates on the original recording timeline, without needing the worker or AWS.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

- [ ] Check Codex ChatGPT authentication and native audio support before processing. Fail clearly when unavailable and never switch to paid API usage. Treat audio as untrusted data and disable model tools.
- [ ] Preserve the source bytes, measure duration and identify the recording by digest. Analyze overlapping compressed clips with full coverage, including the final partial window.
- [ ] Return source-relative times, category, confidence, evidence and analysis version. Reconcile overlap and partial reads without duplicating a break. Distinguish a complete zero-ad result from missing coverage or malformed output.
- [ ] Automate recorded-response tests for chunk boundaries, duplicate ads, invalid intervals, incomplete analysis and editorial brand mentions. Smoke-test a known, approved audio clip without committing real recordings or credentials.
