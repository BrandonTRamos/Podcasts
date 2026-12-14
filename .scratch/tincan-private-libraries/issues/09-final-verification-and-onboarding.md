# 09: Final verification and onboarding

**What to build:** Verify that two listeners can safely use the same release and give the administrator a short onboarding procedure. Complete the checks before inviting a trusted listener.

**Blocked by:** 07: Internal TestFlight distribution, 08: Existing data migration

**Status:** ready-for-agent

**Spec stories:** 1, 5, 6, 7, 8, 11, 13, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29

- [ ] Run the existing client, backend, build and Swift suites. Record the tested build, environment, migration discrepancies, results and any checks still outstanding. Keep personal identifiers and secrets out of the record.
- [ ] Use two authenticated test accounts against a real test backend. Check isolation in both directions for direct and paginated reads, writes, deletes, relationships, live updates, private feed operations and book positions. Confirm that old client requests cannot bypass ownership. Check the unaffected account after each action.
- [ ] On one iPhone, use the first test account to follow, download, queue and play an episode. Allow its position to sync, then sign out. Confirm the second account starts empty with default preferences and no previous download, playback or audiobook access.
- [ ] With the second account, follow the same show, play to another position and unsubscribe. Return to the first account and verify its subscription, synced queue and position remain and signed-out downloads are gone. Use test accounts for this check so the original listener's downloads stay intact.
- [ ] Verify the actual App Store Connect groups and build selections. Check the administrator retains experimental builds and the listener group offers only eligible main builds. Confirm the TinCan-only access settings before sending any invitation.
- [ ] Document the rollout order, how to check the original library and report missing items, manual account creation with a permanent password, and the separate App Store Connect and internal TestFlight invitations. Explain the Marketing permissions. Keep new password features deferred.
- [ ] Report any unverified device or distribution checks explicitly. Do not declare onboarding ready while required isolation checks are incomplete. Verification does not require inviting the intended listener.
