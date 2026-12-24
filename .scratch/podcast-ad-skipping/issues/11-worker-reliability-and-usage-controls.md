# 11: Worker reliability and usage controls

**What to build:** Keep preparation recoverable and bounded when the computer sleeps, connectivity drops or Codex capacity runs low.

**Blocked by:** 05 Automated episode processing

**Status:** ready-for-agent

- [ ] Persist a checkpoint with overlap and expiring work claims. Recover abandoned attempts without duplicate publication. Distinguish pending, processing, ready, retryable failure and expired results.
- [ ] Bound concurrency, retries and usage. Back off on throttling, allow later episodes past failures and pause new jobs when the configured budget is exhausted. Do not recreate expired recordings on every poll.
- [ ] Report backlog, audio minutes, elapsed time, retries, failures, bytes and available model usage. Redact sensitive data. Clean up abandoned temporary media and prevent publication after revocation.
- [ ] Automate crash-and-restart, concurrent timer, partial upload, offline recovery, expired lease, exhausted budget and rate-limit tests. Verify the operator can resume work without reprocessing ready episodes.
