# 04: Account switching

**What to build:** Let a listener hand over an iPhone without exposing the previous session. Keep the same listener's offline library usable through a relaunch or temporary loss of connectivity.

**Blocked by:** None (can start immediately)

**Status:** done

**Spec stories:** 7, 8, 21, 22, 23, 24, 25

- [x] Bind the local library, restored screens, device preferences, player, queue and pending podcast listening changes to the active TinCan account. Keep the existing navigation and settings defaults.
- [x] Explicit sign-out stops playback, clears the local library, preferences and pending changes, and leaves synced data intact. Signing back in restores the listener's synced library. Tickets 05 and 06 cover downloaded audio and audiobook access.
- [x] Retain the known listener's offline access and pending changes on session expiry. Reconnect and send changes only for the same account. Switching accounts after expiry must complete cleanup before displaying the next library.
- [x] After sign-out, late observers, outstanding requests, stored native changes and lock-screen actions cannot restore old content or write into the next account. Interrupted cleanup resumes safely on relaunch.
- [x] Keep unassigned legacy data inaccessible to a different listener and available for verified migration in ticket 08.
- [x] Drive the existing session, offline and listening tests across two logins on one persistent fake device. Cover interruption, late callbacks, same-account renewal and a different login after expiry. Extend native stored-change tests where behavior changes.

## Comments

- 2026-12-14. The agreed test boundaries were the full app with the persistent fake iPhone and the Swift stored-change journal (Testing Decisions 1). Failing cases reproduced a save before renewal, a follow-up queue write after switching, an old authentication answer, a delayed lock-screen skip, and stale edits and playback history. Tests also cover interrupted cleanup, rejected handover writes, same-account renewal, returning to synced data and keeping legacy records unassigned.
- The app uses the authenticated subject to scope local records and native playback. A keychain marker makes cleanup repeatable. See [account changes and integration points](../../../docs/iphone/sign-in.md#account-changes-and-integration-points) for downloads (05), the shelf (06) and verified adoption (08). These pieces and real backend isolation are separate tickets.
- The Linux Swift 6.2 harness ran 21 portable stored-change tests successfully, including both new cases. Linux returns nil for Apple's backup-exclusion resource flag, so that existing test failed here and was excluded from the portable rerun. The harness adapted XCTest discovery to async on Linux. All changed Swift files parsed. Xcode compilation, Apple-platform tests and physical-device checks remain unverified.
- Rebased on integration commit `0fecf77`. Lint, client and backend typechecks, all 1,070 tests across 75 files, the iPhone web build and `git diff --check` passed. No deployment, real accounts, invitations or production access.
