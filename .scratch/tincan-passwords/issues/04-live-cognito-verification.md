# 04: Live Cognito verification

**What to build:** Demonstrate that all three flows work against real Cognito with delivered email and that each listener retains exclusive access to their library.

**Blocked by:** 02: Forgot password, 03: First-login password setup

**Status:** done

**Spec stories:** 1, 2, 3, 4, 5, 7, 8, 9, 11, 13, 14, 16, 17, 18, 19, 20, 22, 23, 29, 30

- [x] Verify the isolated sandbox, user pool, app client and test revision. Check verified email recovery and user-existence protection. Use two disposable TinCan accounts with controlled inboxes and synthetic library data. Keep production accounts untouched.
- [x] Exercise the app against the sandbox. Confirm an existing listener can sign in normally. For a new listener, follow the documented temporary access and reissue procedure on the same pending account. Confirm the superseded credential fails and completing setup opens only the new listener’s empty library.
- [x] Give the listeners distinct subscriptions and listening state. Change a known password in Settings. Verify a wrong current password is rejected and a successful change leaves the same account and library accessible.
- [x] Request recovery for a controlled address and compare the visible response with an unknown address. Verify actual email delivery, resend, code confirmation and rejection of a previously used code. Confirm recovery returns to sign-in without granting a session.
- [x] After each completed flow, verify in a fresh session that the replaced credential fails and the new one works. Verify the account identity and expected library contents. Check the other listener’s credentials, library and listening state remain unaffected.
- [x] Record the environment, revision, redacted observations and any unresolved checks. Exclude inbox contents, identifiers, credentials, codes, tokens and raw logs. Keep the ticket open if any required check remains unverified.

## Comments

### Preliminary sandbox check · 2026-12-14

**Open pending controlled inbox verification.** Revision `9f971858` ran in a new disposable Amplify sandbox in us-east-1. The rendered iPhone app used live Cognito and AppSync in Chromium with the simulated native bridge. Both accounts used reserved, non-delivering addresses with invitations suppressed. The verified flag on these synthetic accounts does not establish inbox control. No email or recovery code was requested. Production, existing sandboxes and distribution were untouched.

- Matched the AWS account and region to TinCan and the generated pool, client, identity pool and AppSync endpoint to the new stack. Confirmed an empty pool, invite-only creation, verified-email-only recovery, enabled user-existence protection and no alert subscriptions.
- Established the first listener through temporary setup and confirmed ordinary sign-in. For the second, checked the same enabled, pending identity before and after temporary reissue. The original credential failed. The replacement reached setup without library access. Completing setup opened an empty library directly. In fresh sessions, each consumed temporary password failed and each personal password worked.
- Followed a different synthetic feed per listener. One marked an episode played and the other queued an episode. Fresh sessions confirmed each identity, its single subscription and its own listening state. In Settings, the first listener could correct a rejected current password, save a new one and reopen the same library without signing in again. The previous password failed in a fresh session. The new password worked. The second login and both libraries remained intact, including after switching accounts in both directions.
- Checked the visible sign-in error manually because the app added temporary-expiry guidance beyond the harness’s expected text. No tested passwords appeared in browser storage or the copied playback log. Opened and cancelled recovery without submitting. All 69 session tests also passed with simulated Cognito.
- Removed the disposable sandbox and verified deletion of all 13 stacks, the pool, AppSync API and seven data tables. Removed seven associated Lambda log groups and deleted local outputs and private run logs.
- **Remaining after authorization** — Repeat with two disposable controlled inboxes and an unregistered comparison address. Compare recovery prompts, verify delivery and resend, confirm a code, check return to sign-in without a session and reject reuse of the consumed code. Recheck replaced and new credentials, identity, both libraries and listening state in fresh sessions after each flow. Physical iPhone checks remain with ticket 05.

### Controlled recovery check · 2026-12-14

Retested in a fresh us-east-1 Amplify sandbox at `7db50c7`. Only this ticket differed from `9f971858`. The rendered iPhone app ran in headless Chromium with the simulated native bridge, live Cognito and live AppSync. The two disposable listeners used distinct plus addresses on one owner-controlled Gmail mailbox. Only the first listener requested recovery. The second kept the same personal password throughout the change and recovery checks.

- Matched the account, region, generated pool, client, identity pool and AppSync endpoint to the new stack. The pool started empty with invite-only creation, verified-email-only recovery and user-existence protection enabled. No alerts or invitations were sent. Production and existing sandboxes were untouched.
- Requested recovery before creating the first listener and confirmed the account remained absent. After setup, the same address produced identical visible text and controls, with no delivery details or library access. Confirmed new deliveries to that address, including after **Resend code** cleared the field.
- Both listeners completed temporary setup directly into empty libraries. Reissue preserved the second listener’s verified, enabled, pending identity. The superseded temporary password failed. In fresh sessions, both consumed temporary passwords failed and both personal passwords worked.
- The first listener followed one synthetic show and marked an episode played. The second followed another and queued an episode. Settings rejected an incorrect current password, accepted the correction and kept the first library accessible without another sign-in.
- The resent code returned the first listener to sign-in with the email filled in, an empty password and no library session. Explicit sign-in opened the same library. A second form opened before confirmation rejected the consumed code without an intervening code request. The password attempted during reuse failed.
- After both change and recovery, fresh sessions rejected the replaced password and accepted the new one. Each authenticated identity retained only its own show and expected episode state. The second login still worked after each flow. Switching both ways preserved the separation. Browser storage and copied playback logs contained none of the tested passwords or codes. All 69 simulated session tests passed.
- Verified deletion of all 13 stacks with no retained resources, including the pools, API, seven tables, functions and buckets. Removed seven associated Lambda log groups and the private local run files. No ticket 04 checks remain open. Physical iPhone verification belongs to ticket 05.
