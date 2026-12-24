# 11: Worker reliability and usage controls

**What to build:** Keep preparation recoverable and bounded when the computer sleeps, connectivity drops or Codex capacity runs low.

**Blocked by:** 05 Automated episode processing

**Status:** done

- [x] Persist a checkpoint with overlap and expiring work claims. Recover abandoned attempts without duplicate publication. Distinguish pending, processing, ready, retryable failure and expired results.
- [x] Bound concurrency, retries and usage. Back off on throttling, allow later episodes past failures and pause new jobs when the configured budget is exhausted. Do not recreate expired recordings on every poll.
- [x] Report backlog, audio minutes, elapsed time, retries, failures, bytes and available model usage. Redact sensitive data. Clean up abandoned temporary media and prevent publication after revocation.
- [x] Automate crash-and-restart, concurrent timer, partial upload, offline recovery, expired lease, exhausted budget and rate-limit tests. Verify the operator can resume work without reprocessing ready episodes.

## Verification

`uv run scripts/adSkipping/test/local.py` passed 17 scheduled-worker scenarios with a private temporary home, synthetic publisher, real FFmpeg, recorded model responses, SQLite and disposable DynamoDB and S3. They cover process death and lease takeover, concurrent timers, late discovery and expiry, offline recovery, partial publication and lost acknowledgement, revocation at commit, retry and usage caps, throttling and operator resume. The harness excludes the real Codex executable from the worker's PATH.

[Operator instructions](../../../scripts/adSkipping/README.md) describe the single-host state directory, limits, recovery and the gate ConditionCheckItem permission needed for atomic publication. No live timer, deployment, real feed or model service was used.
