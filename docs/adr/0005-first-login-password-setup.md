# 5. Listeners choose their own TinCan passwords

This updates the account access decision in [ADR 4](0004-one-private-library-per-account.md). Existing accounts retain their credentials. Once invited listeners can install a verified build with setup, the administrator issues temporary access privately and never chooses a listener’s permanent password. [Onboarding](../iphone/onboarding.md) retains the original migration, distribution and two-account checks. TestFlight installation alone grants no library access.

On first sign-in, Cognito requires a personal password. Until Amplify confirms authentication, TinCan has no new listener identity. A challenge can be abandoned, so its tokens stay in memory apart from the active session. Only the current completed attempt can enter the ordinary keychain and account handover path. A restart requires fresh sign-in. An administrator can replace temporary access only after verifying that the same listener is still pending.
