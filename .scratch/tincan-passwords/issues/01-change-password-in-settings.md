# 01: Change password in Settings

**What to build:** A signed-in listener can change their TinCan password from Settings and keep listening. Establish the new password and confirmation fields that recovery and first sign-in will reuse.

**Blocked by:** None (can start immediately)

**Status:** done

**Spec stories:** 1, 2, 3, 4, 5, 6, 24, 25, 26, 27, 28, 29, 30

- [x] Settings has a TinCan account section separate from Audiobookshelf. Change password asks for the current password, new password and confirmation. Cancel returns to Settings without submitting.
- [x] The shared fields show the configured password rules before submission, mask entries, preserve characters exactly, support paste and iPhone Password AutoFill, and flag mismatches before sending. Accessible labels and announcements cover progress, errors and success.
- [x] Require a confirmed online session. Use Amplify Auth to change the authenticated listener’s password. Prevent duplicate requests and allow correction of a wrong current password or a password rejected by Cognito. Confirm success only after Cognito accepts the change.
- [x] Never queue an offline request. Distinguish an unavailable connection from a lost response after submission. Explain how to check an uncertain result. Offer sign-in again on expiry without performing explicit sign-out cleanup.
- [x] Preserve playback, downloads, preferences, queue, listening state and unsent listening changes for the same listener. Keep the session while valid. A late response after leaving Settings, signing out or changing listeners cannot affect another session or screen.
- [x] Clear secrets on success, cancellation or exit. Keep passwords out of saved app data, keychain session records, the playback log and error reports.
- [x] Drive the rendered iPhone app with real Amplify Auth and the existing simulated Cognito network, native bridge and data service. Cover success, validation, retries, duplicate taps, offline and uncertain outcomes, expiry, preservation of local data and a delayed response after switching listeners. Check saved data and logs for synthetic secrets.

## Comments

- Implemented the Settings change with Amplify Auth. Recovery and first sign-in can render `NewPasswordFields` and use `readNewPassword(new FormData(form))` to check the entries without trimming them.
- Lint, typecheck, and the iPhone web build passed. All 98 tests in the seven relevant suites passed, including 15 rendered password-change tests with simulated Cognito, native services, and data.
- Automated checks cover paste and AutoFill markup. Live credential checks and physical iPhone behavior remain for tickets 04 and 05.
