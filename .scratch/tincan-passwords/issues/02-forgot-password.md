# 02: Forgot password

**What to build:** A listener who forgot their password or must reset it at sign-in can use an emailed code to choose a new one and sign back in to the same private library.

**Blocked by:** 01: Change password in Settings

**Status:** done

**Spec stories:** 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 24, 25, 26, 27, 28, 29, 30

- [x] Offer Forgot password? on the sign-in screen. Reuse the entered email and allow correction. Route a required password reset from Cognito into the same flow. Discard any previously typed password.
- [x] Request a code through Amplify Auth for delivery to the account’s verified email. Show the same conditional message and next screen for eligible and unknown addresses. Reveal no account-specific delivery details or raw provider errors.
- [x] Keep the active form usable across a trip to Mail. Support paste and one-time code AutoFill, including leading zeroes. Bind confirmation to the email used for the request. Changing email starts a fresh attempt.
- [x] Allow correction of a wrong code and a fresh request for an expired or missing code. Clear the code field on resend. Explain when to wait or contact the administrator, including inaccessible mail and pending invitations, without disclosing account status.
- [x] Reuse the shared password fields and confirm the reset with Cognito. On confirmed completion return to sign-in with the email filled and password empty. Neither a request nor a completed reset establishes a session or opens a library.
- [x] Announce progress and errors, prevent duplicate submissions and handle offline or uncertain outcomes without queuing work. Clear secrets on completion, cancellation or exit. Ignore abandoned responses after retries, email changes or a different listener signing in.
- [x] Test voluntary and required recovery through the rendered app with real Amplify Auth and simulated Cognito. Cover equivalent prompts, Mail return, code errors, resend, throttling, validation, cancellation, connection loss and delayed replies. Verify the same listener’s retained data survives reauthentication, another listener cannot access it, and no password or code reaches saved data or logs.

## Comments

- Forgot password and required resets use the same recovery screen. Only a completed sign-in can reopen the library. Changing the email replaces the form and discards pending replies.
- Lint, typecheck and the iPhone web build passed. All 170 tests in eight relevant suites passed, including 14 rendered recovery cases with real Amplify Auth and simulated Cognito, native services and data.
- Automated checks cover paste, AutoFill markup, foreground return and account isolation. Tickets 04 and 05 cover live email delivery, credential validity and physical iPhone behavior.
