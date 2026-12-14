# 07: Internal TestFlight distribution

**What to build:** Keep the administrator's existing internal builds and automatically offer only eligible main releases to a separate internal listener group. Prepare distribution without inviting anyone before verification.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

**Spec stories:** 26, 27, 28, 29

- [ ] Keep the administrator's all-builds group intact. Document a separate internal listener group with automatic inclusion of all uploads disabled and a TinCan-only Marketing role without reports or signing resources.
- [ ] After successful processing, assign the exact main build to the listener group for pushes, scheduled releases and manual releases from main. Keep experimental builds, previous shared-library builds and failed uploads out of that group.
- [ ] Make listener distribution safe to prepare independently. Keep it inactive until the isolated release is ready. If the intended build or group cannot be identified, do not substitute another build or group.
- [ ] Use simulated release inputs in the existing build tests to verify branch selection, processing failure, retry and the administrator's continued access. Keep signing credentials and account identifiers out of the repository and logs.
- [ ] Use internal testing only. Do not submit for external review, create review credentials or send invitations. Ticket 09 verifies the actual group and release selection.
