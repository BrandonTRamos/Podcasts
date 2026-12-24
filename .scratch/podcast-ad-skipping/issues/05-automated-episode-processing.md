# 05: Automated episode processing

**What to build:** Prepare new episodes automatically on the owner’s Pop!_OS computer so that an eligible release becomes playable from private storage without opening TinCan.

**Blocked by:** 01 Account eligibility and settings, 03 Private audio storage, 04 Precise ad boundaries

**Status:** done

- [x] Run an installable standalone worker on a 15-minute systemd timer with catch-up after sleep. Read new releases from the existing Library starting at activation. Leave the historical catalog and Listening state untouched.
- [x] Use the server eligibility gate for discovery and publication. Exclude private, paid and unclassified feeds unless explicitly approved for external audio analysis. Never process another Listener’s copy.
- [x] Choose the tested download method per show, with ordinary retrieval on failure. Reject corrupt or truncated media. Never select solely by duration or assume a shorter recording contains no ads.
- [x] Run analysis and boundary refinement on one recording and publish its original bytes and manifest together. Deduplicate repeated discovery, clean up temporary files and leave failures unavailable for prepared playback.
- [x] Automate a complete scheduled run with fixture releases, recorded model responses and disposable storage. Verify repeat runs, a zero-ad release, invalid media and revocation during analysis.

## Verification

[Worker installation and local verification](../../../scripts/adSkipping/README.md) cover the systemd user units, explicit approval by Podcast ID and the shared prepared playback configuration. The Library does not classify privacy, so the default approval list is empty. No live timer, deployment, real subscription or model call was used.

`uv run scripts/adSkipping/test/local.py` passed six scenarios using a synthetic publisher, recorded Astra responses, real FFmpeg and disposable DynamoDB and S3. These cover playback of the original bytes with refined intervals, repeat polling, a zero-ad result, account isolation, revocation during analysis, curl fallback, invalid media and the default command. The analysis tests also cover a truncated MP3 that still decodes. Systemd verified the units and quarter-hour calendar. Ticket 11 owns durable checkpoints, leases, retry controls and recovery after crashes.
