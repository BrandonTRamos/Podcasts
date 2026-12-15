# 04: Live Cognito verification

**What to build:** Demonstrate that all three flows work against real Cognito with delivered email and that each listener retains exclusive access to their library.

**Blocked by:** 02: Forgot password, 03: First-login password setup

**Status:** ready-for-agent

**Spec stories:** 1, 2, 3, 4, 5, 7, 8, 9, 11, 13, 14, 16, 17, 18, 19, 20, 22, 23, 29, 30

- [ ] Verify the isolated sandbox, user pool, app client and test revision. Check verified email recovery and user-existence protection. Use two disposable TinCan accounts with controlled inboxes and synthetic library data. Keep production accounts untouched.
- [x] Exercise the app against the sandbox. Confirm an existing listener can sign in normally. For a new listener, follow the documented temporary access and reissue procedure on the same pending account. Confirm the superseded credential fails and completing setup opens only the new listener’s empty library.
- [x] Give the listeners distinct subscriptions and listening state. Change a known password in Settings. Verify a wrong current password is rejected and a successful change leaves the same account and library accessible.
- [ ] Request recovery for a controlled address and compare the visible response with an unknown address. Verify actual email delivery, resend, code confirmation and rejection of a previously used code. Confirm recovery returns to sign-in without granting a session.
- [ ] After each completed flow, verify in a fresh session that the replaced credential fails and the new one works. Verify the account identity and expected library contents. Check the other listener’s credentials, library and listening state remain unaffected.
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
