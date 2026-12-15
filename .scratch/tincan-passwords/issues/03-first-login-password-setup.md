# 03: First-login password setup

**What to build:** An invited listener signs in with a temporary password, chooses their permanent password and enters their own library. The administrator can issue or replace temporary access without knowing the listener’s permanent password.

**Blocked by:** 01: Change password in Settings

**Status:** ready-for-agent

**Spec stories:** 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30

- [ ] Accept temporary credentials through the usual sign-in screen. On Cognito’s new password challenge, clear the temporary password and present the shared new password and confirmation fields. Existing listeners with permanent passwords sign in as before.
- [ ] Complete the active challenge through Amplify Auth. Only completed authentication can establish the listener’s identity. Use the normal keychain, previous-listener cleanup and account preparation path. A new listener enters an empty library without signing in twice.
- [ ] Allow correction of a rejected password. Announce progress and errors, prevent duplicate submissions and handle offline or uncertain outcomes without queuing work. Restart sign-in for interrupted or expired challenges. Explain how to obtain replacement temporary access if the credential expired.
- [ ] Cancellation, an unsupported step or a late reply to an abandoned challenge cannot activate a session, attach tokens to a different listener or grant library access. Clear secrets on completion or exit and keep them out of saved data and logs.
- [ ] Update the sandbox and listener onboarding instructions and record the follow-up to ADR 4. Verify the intended pool, listener identity, email and existing account status. Create new accounts with a unique temporary password, suppress the automatic invitation and deliver access privately. Document safe reissue to the same pending account without resetting established listeners.
- [ ] Keep account creation invite-only and separate from TestFlight. Retain existing rollout checks and switch the onboarding procedure only once listeners can install a compatible build.
- [ ] Exercise existing and first-time sign-in through the rendered app with real Amplify Auth and simulated Cognito. Cover rejected passwords, cancellation, interrupted and expired challenges, connection loss, token persistence after relaunch and delayed completion across two listeners. Verify isolation of libraries, downloads, Audiobookshelf access and pending writes, and check for stored or logged secrets.
