# 05: Automated episode processing

**What to build:** Prepare new episodes automatically on the owner’s Pop!_OS computer so that an eligible release becomes playable from private storage without opening TinCan.

**Blocked by:** 01 Account eligibility and settings, 03 Private audio storage, 04 Precise ad boundaries

**Status:** ready-for-agent

- [ ] Run an installable standalone worker on a 15-minute systemd timer with catch-up after sleep. Read new releases from the existing Library starting at activation. Leave the historical catalog and Listening state untouched.
- [ ] Use the server eligibility gate for discovery and publication. Exclude private, paid and unclassified feeds unless explicitly approved for external audio analysis. Never process another Listener’s copy.
- [ ] Choose the tested download method per show, with ordinary retrieval on failure. Reject corrupt or truncated media. Never select solely by duration or assume a shorter recording contains no ads.
- [ ] Run analysis and boundary refinement on one recording and publish its original bytes and manifest together. Deduplicate repeated discovery, clean up temporary files and leave failures unavailable for prepared playback.
- [ ] Automate a complete scheduled run with fixture releases, recorded model responses and disposable storage. Verify repeat runs, a zero-ad release, invalid media and revocation during analysis.
