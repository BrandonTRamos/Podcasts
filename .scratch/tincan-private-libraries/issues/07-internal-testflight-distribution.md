# 07: Internal TestFlight distribution

**What to build:** Keep the administrator's existing internal builds and automatically offer only eligible main releases to a separate internal listener group. Prepare distribution without inviting anyone before verification.

**Blocked by:** None (can start immediately)

**Status:** done

**Spec stories:** 26, 27, 28, 29

- [x] Keep the administrator's all-builds group intact. Document a separate internal listener group with automatic inclusion of all uploads disabled and a TinCan-only Marketing role without reports or signing resources.
- [x] After successful processing, assign the exact main build to the listener group for pushes, scheduled releases and manual releases from main. Keep experimental builds, previous shared-library builds and failed uploads out of that group.
- [x] Make listener distribution safe to prepare independently. Keep it inactive until the isolated release is ready. If the intended build or group cannot be identified, do not substitute another build or group.
- [x] Use simulated release inputs in the existing build tests to verify branch selection, processing failure, retry and the administrator's continued access. Keep signing credentials and account identifiers out of the repository and logs.
- [x] Use internal testing only. Do not submit for external review, create review credentials or send invitations. Ticket 09 verifies the actual group and release selection.

## Comments

- 2026-12-14. Agreed release test boundary (spec, Testing Decisions 4) was the upload command with simulated GitHub inputs, macOS tools and App Store Connect. The first failing case uploaded for the administrator but did not associate the processed build. Further red-to-green cases covered eligibility, failed uploads, delayed processing, identity changes, group checks and assignment retries.
- `npm run check` passed (lint, typecheck and 1,059 tests, including 27 release simulations). All 60 build tests also passed separately. `npm run build`, shell syntax and workflow YAML parsing passed. The simulated release used version 2.0, build 52.2. No signed build, deployment, Apple account changes, invitations or live checks were made.
- Distribution remains inactive. Ticket 09 must verify isolation, the existing key's access, the administrator's all-builds group, the separate empty internal group and the actual release selection before onboarding. See [activation and verification](../../../docs/iphone/builds-and-signing.md#internal-listener-distribution-private-libraries-ticket-07). Swift and device verification remain outside this simulation.
