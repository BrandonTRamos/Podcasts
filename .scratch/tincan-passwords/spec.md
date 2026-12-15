# TinCan account passwords

Status: ready-for-agent

## Problem Statement

Today an administrator chooses my permanent TinCan password and sends it to me. I cannot replace it in the iPhone app. If I forget it, I need the administrator again. If they give me a temporary password, TinCan stops at sign-in with an unsupported step.

I want to choose my own password, change it and recover access without risking my private library or losing what I listened to offline.

## Solution

Give listeners three ways to set a password in the iPhone app.

- **Change password** in **Settings → Account** asks for the current password, a new password and confirmation. After saving, the listener can keep listening.
- **Forgot password?** on the sign-in screen sends a code to the verified email for an eligible TinCan account. The listener enters the code, chooses and confirms a new password, then signs in.
- **First sign-in** starts with an invitation and a temporary password. TinCan asks the listener to choose and confirm a personal password before opening their library.

Existing listeners keep their current credentials. An administrator still creates each account by invitation. A TestFlight invitation only lets a listener install the app.

## User Stories

### Changing a known password

1. As a listener, I want to find Change password in Settings under TinCan account, so that I know which login I am changing.
2. As a listener, I want to enter my current password, so that someone using my unlocked iPhone cannot change it just because TinCan is open.
3. As a listener, I want to correct a wrong current password and try again, so that a typing mistake does not end my session.
4. As a listener, I want confirmation when the change succeeds, so that I know which password to use next time.
5. As a listener, I want to keep playing my episode and retain my downloads, queue and unsent listening changes, so that changing my password does not interrupt listening.
6. As a listener whose session has expired, I want a way to sign in again, so that I can change my password without clearing my iPhone.

### Recovering access

7. As a listener, I want Forgot password? beside sign-in, so that I can recover access without remembering my password.
8. As a listener, I want to reuse or correct the email I entered, so that I can request a code for the right TinCan account.
9. As a listener, I want the code delivered to my verified email, so that I can prove I control the account.
10. As a listener, I want to switch to Mail and back to enter or paste the code, so that I can finish recovery on one iPhone.
11. As a listener, I want to retry a mistyped code or request another if it expires or never arrives, so that I can finish without administrator help.
12. As a listener, I want to know when to wait before retrying or contact the administrator, so that repeated requests do not make a delivery problem worse.
13. As a listener, I want to enter and confirm a new password with my code, so that I can replace a forgotten password.
14. As a listener, I want to return to sign-in with my email filled in after a reset, so that I can verify my new password and reopen my library.
15. As a listener required to reset my password at sign-in, I want TinCan to guide me through recovery, so that I can continue without interpreting a technical error.
16. As a listener, I want recovery prompts to keep account membership private, so that someone cannot check whether my email belongs to a listener.

### First sign-in

17. As an administrator, I want to give an invited listener a temporary password privately, so that I never need to know their permanent password.
18. As a new listener, I want to enter the temporary password on the usual sign-in screen, so that I can get started without a separate registration process.
19. As a new listener, I want a clear prompt to set my own password before gaining access, so that the temporary password cannot remain my regular login.
20. As a new listener, I want TinCan to open my empty library once setup succeeds, so that I can start listening without signing in twice.
21. As a new listener, I want to restart interrupted setup or get a replacement for an expired temporary password, so that I am not stranded at sign-in.
22. As an administrator, I want to reissue temporary access to the same pending account, so that I avoid duplicate accounts and accidental changes to an established listener’s login.
23. As an existing listener, I want my current password to keep working after the upgrade, so that I can choose when to change it.

### Shared behavior

24. As a listener, I want to see the password requirements before submitting and know when the entries differ, so that I can fix mistakes immediately.
25. As a listener, I want clearly labeled, masked password fields that work with iPhone Password AutoFill, so that I can use a strong password without retyping it.
26. As a listener, I want progress and errors announced accessibly, so that I know when to wait and what to correct.
27. As a listener, I want to cancel a form and start over safely, so that the next person using the phone cannot resume my unfinished attempt.
28. As a listener without a connection, I want to know that a password operation needs the internet, so that I can retry later and keep listening to downloads where available.
29. As a listener, I want passwords and codes kept out of saved app data and the playback log, so that I can share the log safely.
30. As a listener sharing an iPhone, I want access limited to the authenticated listener’s library, so that a reset or first sign-in cannot reveal someone else’s data.

## Implementation Decisions

### Account and session boundaries

- Keep the existing Cognito user pool, Amplify Auth and invite-only model. Extend the current authentication service, its Amplify implementation and the iPhone session wrapper. Keep administrative operations outside the app. No new password store, custom email service, library schema change or data migration is needed.
- Distinguish completed sign-in, a new password challenge, required recovery and failure. Only completed sign-in establishes the authenticated listener. Use the same keychain, account preparation and previous-listener cleanup path for normal sign-in and completed first sign-in. Never use the typed email as the library identity.
- A pending challenge, a code request and a successful password reset grant no session or library access. Bind each attempt to its originating flow and account. Discard abandoned attempts. Prevent delayed responses from attaching tokens, opening a library or updating another listener’s screen after cancellation, sign-out or a switch.
- Preserve the current distinction between session expiry and explicit sign-out. Expiry preserves the same listener’s local data while sync waits for authentication. Explicit sign-out retains its existing cleanup behavior. A password operation must never trigger that cleanup on its own.

### Three flows

- **Change.** Add a TinCan account section in Settings, distinct from Audiobookshelf. Require a confirmed online session. Submit the current and new passwords through Amplify’s [updatePassword](https://docs.amplify.aws/react/build-a-backend/auth/manage-users/manage-passwords/). On success clear the fields and show confirmation. Keep the current session while valid. If it expires, offer the existing sign-in path without discarding local data.
- **Recover.** Start from Forgot password? or Amplify’s required reset step. Use [resetPassword and confirmResetPassword](https://docs.amplify.aws/react/build-a-backend/auth/manage-users/manage-passwords/) with the same email throughout an attempt. Offer a fresh code on request, clear the previous input and allow the listener to change email by restarting. Honor Cognito’s completion result. Return to sign-in with the email and an empty password field. Never automatically sign in after recovery.
- **Privacy.** Use the same response and next screen for eligible and unknown addresses. For example, “If this email can receive a code, check your inbox.” Keep account-specific delivery details private. Offer general guidance for missing mail, an inaccessible inbox or a pending invitation. Allow retry for invalid codes, resend for expired codes and a wait message for throttling. Verify the app client’s user-existence protection and the pool’s [verified email recovery settings](https://docs.aws.amazon.com/cognito/latest/developerguide/managing-users-passwords.html) before rollout.
- **First sign-in.** On Amplify’s [new password challenge](https://docs.amplify.aws/react/frontend/auth/sign-in/), clear the temporary password and collect a new password and confirmation. Complete the active challenge with confirmSignIn. If the challenge has expired or been lost, restart sign-in. If temporary access has expired, explain how to request a replacement. Handle unexpected steps safely without exposing raw provider messages.
- **Invitations.** Update sandbox and listener onboarding instructions. Verify the intended pool, listener’s email and absence of an existing account. Keep private delivery and invitation suppression when [creating a user with a temporary password](https://docs.aws.amazon.com/cognito-user-identity-pools/latest/APIReference/API_AdminCreateUser.html). Leave the account pending a password change. Document how to verify identity and reissue temporary access to a pending listener, including how to handle expiry. Never issue a permanent password as part of normal onboarding. Only switch onboarding once listeners can install a compatible build.

### Forms and errors

- Reuse the iPhone app’s existing screens and form conventions. Share the new password and confirmation behavior across all flows. Show the configured rules up front. Today they require at least eight characters with uppercase, lowercase, a number and a symbol. Require matching entries, preserve password characters exactly and let Cognito enforce policy.
- Use accessible labels, masked fields, iPhone username, current password, new password and one-time code hints, paste support and announced errors and success. Prevent duplicate submissions. Keep an active form usable when returning from Mail. Clear secrets on completion, cancellation or leaving the flow. Do not save passwords or codes in app storage, keychain session records, analytics, logs or error reports.
- Never queue password operations for later. If a connection drops after submission and the outcome is unknown, explain how to check by signing in with the new password or using recovery. Never report success without confirmation.

## Testing Decisions

Use one primary automated test boundary. Drive the rendered iPhone app through visible controls with real Amplify Auth and the existing simulated Cognito network, native bridge and data service. Extend the iPhone session tests’ network fake for password operations and challenges. Follow the Settings and signing-back-in tests for navigation, downloads and account cleanup. Assert what the listener can do, what survives relaunch and what remains private. Avoid assertions about component state, internal call order or SDK internals.

- **Change.** Cover success, wrong current password, invalid or mismatched entries, duplicate taps, offline use, an uncertain network outcome and session expiry. Check playback, downloads, preferences, queue and pending listening changes survive for the same listener.
- **Recover.** Cover voluntary and required reset, equivalent prompts for unknown and eligible addresses, bad and expired codes, resend, throttling, changing email, returning from Mail and successful return to sign-in. Verify a reset alone never opens a library.
- **First sign-in.** Cover ordinary existing logins, temporary access, rejected passwords, cancellation, interrupted and expired challenges, successful setup and relaunch with the correct keychain session. Verify no new account access before completion.
- **Isolation.** Exercise two listeners on one simulated phone, including delayed replies after a switch. Verify private libraries, downloads, Audiobookshelf access and pending writes stay separate. Check saved app data and the playback log for synthetic passwords and codes.
- **Live sandbox.** Use two disposable accounts and controlled inboxes. Exercise all three flows with real Cognito and email delivery. Verify that each replaced password fails, the new password works, a used code cannot be reused and the same account retains its library. Confirm the second listener remains unaffected. The network fake cannot establish real credential validity or delivery.
- **Physical iPhone.** Check Password AutoFill, confirmation, paste, the trip to Mail and back, and sign-in after relaunch on a compatible build with dedicated test credentials. Verify the build’s backend first. Standard TestFlight builds use production. Keep sandbox checks separate and never reset a real listener’s password for testing. Record the build, environment and redacted outcomes, including any checks still outstanding.

## Out of Scope

Public sign-up, changing email addresses, SMS recovery, multi-factor authentication, passwordless sign-in, an administrator UI, forced resets for existing listeners, a sign-out-all-devices feature, changes to Audiobookshelf credentials, TestFlight distribution changes and changes to library ownership or sign-out cleanup.

## Further Notes

ADR 4 deferred recovery and first-login setup during the private library migration. This follow-up replaces its permanent-password onboarding procedure for new invitations once a compatible build is available. Preserve its invitation and privacy rules. Record the revised onboarding decision alongside the existing ADR when implementing the feature. ADRs 2 and 3 still apply. The iPhone app remains the only client.
