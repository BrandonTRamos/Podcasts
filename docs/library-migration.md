# Carrying the original TinCan library forward

This is an administrator operation. It is separate from deployment. Never run it on a new listener’s behalf. Keep listener distribution and invitations off through [final verification](../.scratch/tincan-private-libraries/issues/09-final-verification-and-onboarding.md).

## Before deploying the private backend

1. Establish that the old library had just one listener. Confirm their existing login and Cognito subject independently using the known original account and its pool. If previous access is uncertain, stop. Neither login order nor an email address alone proves ownership.
2. Use Node 24, `npm ci` and the intended AWS profile. In a private directory outside the checkout, create `target.json` with string fields `account` (AWS account number), `region` (us-east-1), `stack` (full Amplify root stack ARN), `pool` (user pool ID), `client` (app client ID), `api` (AppSync API ID), `email` and `subject` (original Cognito sub). Check the deployed outputs against the intended environment. Keep both input files private. Never paste identifiers, feed URLs, session data or AWS responses in a report.
3. Finish syncing older devices online. Close the old app everywhere, let outstanding writes and refreshes settle, and keep clients closed through verification. Take inventory before the backend changes. Set `P` to that private directory.

```sh
umask 077
npx tsx amplify/migration/run.ts inventory "$P/target.json" "$P/inventory.json"
```

The inventory contains the verified target, physical table IDs and per-record hashes. There is no library backup. Compare counts with the original library. Resolve uncertain access or unexpected changes before proceeding. If a writer was still active, stop it and repeat inventory into a fresh file before cutover.

## Deploy, check and apply

Deploy the private backend to the **same** environment through its normal authorized path. Confirm that the deployment finished and that old direct model writes are denied. Never upgrade by deleting and recreating the environment. The CLI checks STS, stack membership, pool and client, confirmed enabled account, verified email and subject, API, table identity and the ingest function. A replacement pool, API or table means stop and report the gap.

```sh
npx tsx amplify/migration/run.ts check "$P/target.json" "$P/inventory.json"
# Only after checking the target, assignment counts and any exceptions
npx tsx amplify/migration/run.ts apply "$P/target.json" "$P/inventory.json"
npx tsx amplify/migration/run.ts check "$P/target.json" "$P/inventory.json"
```

- Only `apply` writes. It pins the inventory and original listener in one receipt. Run one copy at a time. On interruption, check again and resume with the same files. Owned rows are never reassigned. Existing book hashes stay inaccessible and the scoped copy uses the original recording ID. Pending requests resume through the ingest handler using the same request ID.
- Compare `starting` with `carried`, `settled` and `ownedChanged`. The last includes later private saves and request outcomes. `assign` and `requeue` should be absent at completion. Report counts by model for `missing`, `conflict`, `late`, `changed`, `expired`, `failed` or `missingCategory`. Some counts overlap. A deleted category leaves its shows under Other. Changed or late shared records stay unassigned. Investigate gaps privately with the original listener. Re-add a missing show or retry a failed subscription from the upgraded client. Never widen authorization or roll back to shared access.
- The old client’s direct saves are denied after cutover. Its old Latest partition no longer finds migrated episodes. Old installed builds can still have local copies. Keep them closed, never share them, and upgrade in place before handing over a phone. Do not sign out or delete the original app to upgrade.

## Verify

Open the upgraded app online with the original login. A completed owner-readable receipt enables one-time adoption. Compare the library, private feeds, older episodes, queue, book places, preferences, last playback, pending edits and downloads with the starting state. Check offline playback after relaunch. If the first launch was offline, reconnect or return to the app online to retry verification. Report gaps without titles, addresses or account details. Explicit sign-out now clears private device data.

Rehearse separately on a new isolated sandbox using only synthetic accounts and records. Keep fixture feeds reachable across deployment. Sign in as the second listener first after the private backend deploys. Both should see no shared data before assignment. After migration verify the graph and request outcome through the original login, deny known-ID reads and direct model writes, save newer positions and repeat `apply`. Compare both libraries again. Complete ticket 09 before any invitation.
