# 04: Live Cognito verification

**What to build:** Demonstrate that all three flows work against real Cognito with delivered email and that each listener retains exclusive access to their library.

**Blocked by:** 02: Forgot password, 03: First-login password setup

**Status:** ready-for-agent

**Spec stories:** 1, 2, 3, 4, 5, 7, 8, 9, 11, 13, 14, 16, 17, 18, 19, 20, 22, 23, 29, 30

- [ ] Verify the isolated sandbox, user pool, app client and test revision. Check verified email recovery and user-existence protection. Use two disposable TinCan accounts with controlled inboxes and synthetic library data. Keep production accounts untouched.
- [ ] Exercise the app against the sandbox. Confirm an existing listener can sign in normally. For a new listener, follow the documented temporary access and reissue procedure on the same pending account. Confirm the superseded credential fails and completing setup opens only the new listener’s empty library.
- [ ] Give the listeners distinct subscriptions and listening state. Change a known password in Settings. Verify a wrong current password is rejected and a successful change leaves the same account and library accessible.
- [ ] Request recovery for a controlled address and compare the visible response with an unknown address. Verify actual email delivery, resend, code confirmation and rejection of a previously used code. Confirm recovery returns to sign-in without granting a session.
- [ ] After each completed flow, verify in a fresh session that the replaced credential fails and the new one works. Verify the account identity and expected library contents. Check the other listener’s credentials, library and listening state remain unaffected.
- [ ] Record the environment, revision, redacted observations and any unresolved checks. Exclude inbox contents, identifiers, credentials, codes, tokens and raw logs. Keep the ticket open if any required check remains unverified.
