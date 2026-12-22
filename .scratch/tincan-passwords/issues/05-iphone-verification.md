# 05: iPhone verification

**What to build:** Confirm on a physical iPhone that listeners can use all three password flows, return from Mail and reopen TinCan with the right private library.

**Blocked by:** 04: Live Cognito verification

**Status:** done

**Spec stories:** 1, 4, 5, 6, 7, 9, 10, 13, 14, 18, 19, 20, 23, 24, 25, 26, 27, 28, 29, 30

- [ ] Verify the installed version, build, revision and backend before entering credentials. Standard TestFlight builds target production. Use dedicated test accounts on a test device with no real listener’s local data at risk. Keep the sandbox results separate. Never reset a real listener’s password for this check.
- [ ] Complete temporary password setup. Check masked fields, Password AutoFill, paste, confirmation, validation and accessible feedback. Confirm the correct empty library opens and the same account returns after relaunch.
- [ ] Follow, download, queue and play a test episode. Change the password in Settings and confirm playback, downloads, preferences, queue and listening state survive. Check cancellation clears entries and an offline attempt leaves downloads playable without submitting later.
- [ ] From sign-in, request recovery, switch to Mail, return to the form and enter the code. Verify paste and the available AutoFill behavior. Complete the reset and confirm a fresh sign-in is required. Verify the new login and synced library after relaunch.
- [ ] Distinguish session expiry from explicit sign-out. Verify reauthentication after expiry preserves the same listener’s local data. Explicit sign-out should clear local downloads. Confirm a second test listener cannot access the previous library, downloads, playback or Audiobookshelf connection.
- [ ] Record redacted outcomes and outstanding checks with the tested build and environment. Keep credentials, codes, personal identifiers, screenshots and raw logs private. Leave incomplete physical checks open and distinguish them from automated or sandbox results.

## Comments

### Preflight · 2026-12-14

At `0cbcb1d` on Linux, Node 24 clean install, web build and Capacitor sync passed with no lockfile or tracked iOS changes. All 77 client build and simulated session tests passed. A separate sync with synthetic `amplify_outputs.json` embedded the expected pool, app client and API endpoint. PR CI compiles unsigned without backend configuration. Ticket 04 used live services in Chromium with a simulated bridge. Its sandboxes were removed.

**All physical checks above remain open.** No Mac or test iPhone was available. Both main and ticket TestFlight builds use production. The [isolated phone check](../../../docs/iphone/onboarding.md#before-rollout) needs a clean iOS 27+ iPhone and an approved build including the review fixes. On a Mac, sync verified fresh sandbox outputs and install through Xcode with development signing. Match the installed build to its revision and sandbox before using two disposable listeners, controlled inboxes in Mail and a synthetic shelf. No installed version or build was verified.

### Post-fix preflight · 2026-12-14

At `6bac6fb` (integration `71b40ec` plus this ticket), Node 24 clean install, all 84 client build and simulated session tests, web build and Capacitor sync passed on Linux. The lockfile and tracked iOS project stayed unchanged. A second sync embedded the verified disposable sandbox’s user pool, client, identity pool and API endpoint.

In Chromium with a simulated bridge and live Cognito and AppSync, both synthetic listeners completed setup. Superseded and consumed temporary passwords failed as expected. Settings rejected an incorrect current password, accepted the correction and kept the session open. Fresh sign-ins rejected the old password and accepted the new one. Switching both ways preserved separate subscriptions and played or queued state. The first feed request stayed pending. Retrying through the app succeeded. No tested passwords appeared in browser storage or copied playback logs.

Invitations were suppressed. No email or code was requested. Verified deletion of all 13 sandbox stacks and associated log groups. Removed private run files. **All physical checks remain open.** No signing, distribution or installed build verification occurred.

### 2026-12-21 · Closed without the physical checks

Closed at the owner's request on 2026-12-21, without the checks that are still unticked. That says nothing about whether they would pass: no record of them on a phone exists. A fault found in normal use becomes a new ticket.
