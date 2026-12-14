# Private libraries: one-time migration and recovery

**Do not invite anyone or create a second production user yet.** The legacy API shares all data with every signed-in user. This procedure is for a verified single-listener installation only. Neither deployment nor running the tests migrates records. Do not attach the tool to CI, startup, a stream or a sign-in.

The operator needs separate approval for live checks, costs and data handling, maintenance, merge/deploy, changing production records, signing/release and invitations. Stop on any discrepancy. Keep new access off and preserve the fence, backups and evidence. Never put real identifiers, private feeds, tokens, book details, snapshots, screenshots or command output in the repository, CI or a public review.

## What must survive

- Same Cognito pool, AppSync API, six physical tables and `id` string partition keys. Every legacy row gets `owner` equal to the verified original Cognito `sub` **alone**. Every Episode gets `listing` equal to that same `sub`, including previously unindexed episodes. No other field changes. Dated episodes enter Latest; undated episodes stay out.
- Preserve podcast and category IDs, feed URLs, ordering, episodes, GUIDs, file metadata and listening state. Keep every device `changedAt` (including absence), `addedAt`, fractional queue order, position, rewind, played/finished flag, model timestamp and request expiry. Never synthesize a newer save. See [ADR 1](adr/0001-most-recent-listening-change-wins.md).
- **Audiobooks are only for the verified original listener.** Preserve every bare 64-character lowercase SHA-256 `BookState.id` and its full state. No namespaced keys, new book rows, credential sharing or book setup for invitees. A non-original account must have no book feature or access through any API, subscription, file or native bridge, even with a known ID. An absent or unconfirmed mapping must grant nobody legacy or audiobook access.

## Local rehearsal (no AWS)

Use Node 24 and npm 11 at the checkout root. The fixture is disposable, private and persistent across invocations. It pages one item at a time. Do not run concurrent operations. Use a private directory outside the checkout, on a Unix filesystem.

```sh
npm test -- scripts/library-migration
cli=scripts/library-migration/cli.ts
work=$(mktemp -d)
copy=$(mktemp -d)
node "$cli" fixture init "$work"
node "$cli" fixture inspect "$work"
# Set pin to the printed sha256 after reviewing the inventory.
node "$cli" fixture backup "$work" "$pin"
cp "$work/original.json" "$copy/"
node "$cli" fixture restore "$copy" "$pin"
node "$cli" fixture apply "$work" "$pin"
node "$cli" fixture verify "$work" "$pin"
node "$cli" fixture apply "$work" "$pin"
node "$cli" fixture rollback "$work" "$pin"
node "$cli" fixture verify-original "$work" "$pin"
node "$cli" fixture inspect "$work"
```

Expect ten rows, one dangling optional category, the same backup hash on the independent restore and final inspection, ten changes each way and zero on rerun. Remove the two disposable directories afterward. Tests also interrupt mid-write, simulate conflicts, missing and unexpected rows, delayed indexes and TTL removals. Fixture `restore` creates a new local store only; it cannot write AWS.

## Before scheduling production

1. In an approved, isolated sandbox rehearse **from the old deployment** with one disposable listener and realistic private fixtures. Review the synthesized resource changes and actual physical IDs. Reject table, key, API or pool replacement, a bypass around authorization, or an unplanned index or trigger change. Exercise the live procedure below, including restore, interruption, rollback and reapply, before adding the second sandbox listener.
2. Check both directions with independent real tokens. Exercise direct, raw, nested, guessed-key, index, paging, custom and unauthenticated calls, owner spoof/transfer, relationship changes and malformed IDs. Prove own observeQuery and create/update/delete events arrive (including IAM writes and conditional saves), but foreign observers see nothing. Check same feed, distinct IDs, concurrent retries, OPML, scheduled and manual refresh, deletion during ingest, independent queues and conflict winners, and Latest with over 50 interleaved dated episodes. Check owner-only books and all negative paths above.
3. Exercise upgrade, offline uncertainty, expiry, sign-out and account switches on an isolated installation with matching backend. Include pending native and JS listening changes, interruptions, downloads, late callbacks, player, metadata, logs and caches. Expect no stale playback, flash, foreign acknowledgement, or loss of same-listener content. No sign-out or reinstall to migrate. No schema-changing branch build against production; follow [phone checks](iphone/phone-checks.md).
4. Schedule exclusive maintenance. `main` deploys via `amplify.yml`; a push can also upload to TestFlight. Before merging, hold releases: set `IPHONE_RELEASE_READY` away from `true`, check scheduled/manual and in-flight runs and automatic distribution. Verify the hold independently. Keep it during rollback. Retain a compatible single-listener build and backend revision for recovery. No other deployments or administrators changing users, tables, permissions or jobs during the window.

## Bind the deployment privately

Use an encrypted, access-restricted workstation and volume, a trusted AWS CLI v2 with CLI history and debug logging off, and a dedicated short-lived least-privilege role. No shell tracing. Allow caller identity, stack inventory (including nested stacks), pool user listing, table/TTL descriptions, `dynamodb:DescribeBackup` for the six approved backups and scans of the named tables and indexes. Grant `dynamodb:UpdateItem` only on the six originals for the approved write step. Use separate scoped permissions for backups, restore and infrastructure operations. No application credentials in this tool. Check disk and memory capacity first: it holds the single listener's full inventory and canonical JSON in memory.

1. Independently reconcile the deployed configuration, CloudFormation root stack and nested resources, account, region, API ID, user pool and table names/IDs. Check table keys, active indexes, stream and mapping, schedule, TTL, IAM, encryption, PITR, alarms and deletion protection. Record the original settings privately. Confirm admin-only creation and disabled guests.
2. Verify the intended original account privately against authenticated identity and pool administration records, including prior ownership. Require exactly one enabled, confirmed user and no ambiguity, including deleted/recreated users or old shared data. A list containing a single current user is not proof of history. Do not infer from email, username, first login or row contents. Freeze account administration. Wait for pool changes to settle and independently recheck.
3. Set `TINCAN_LEGACY_SUB` to that exact subject in **server-only deployment configuration** for the approved environment and separately in the protected operator environment. Check it reaches the intended backend functions after deployment, never public outputs, client environment, logs or bundled resources. Do not use a client-prefixed variable. The authenticated `legacyOwner` query returns a Boolean only for its caller. Test missing configuration in isolation: no legacy claim, book access or import. Never reassign the mapping to a replacement account.
4. Create `$work` with mode `0700` outside the checkout, `umask 077`. In a private `target.json` supply the following shape, replacing all placeholders. Use the full stack ARN and immutable `TableId` from `DescribeTable`, not a display name for the ID. Keep the file unchanged. Never commit it.

```json
{
  "account": "<account number>", "region": "<region>", "stack": "<root stack ARN>",
  "pool": "<user pool ID>", "owner": "<verified sub>",
  "tables": {
    "Category": {"name": "<physical name>", "id": "<TableId>"},
    "Podcast": {"name": "<physical name>", "id": "<TableId>"},
    "Episode": {"name": "<physical name>", "id": "<TableId>"},
    "EpisodeState": {"name": "<physical name>", "id": "<TableId>"},
    "BookState": {"name": "<physical name>", "id": "<TableId>"},
    "SubscribeRequest": {"name": "<physical name>", "id": "<TableId>"}
  }
}
```

## Freeze independently of application code

1. Stop imports and new client traffic. Block the AppSync API externally, including old clients and new WebSocket connections, for example with a separately controlled WAF web ACL tested against the actual endpoints. Keep only the worker paths needed to drain outstanding work. Stop scheduled invocation and retries at their sources. Do not trust client version checks or a resolver being replaced by deployment.
2. Reconcile all accepted requests with stream checkpoints, retry queues, async invokes, failures, dead letters, partial episode ingests and actual results. Let known work finish under the original rules with access closed. Settled status alone does not prove ingest finished. Resolve pending or dropped jobs explicitly before TTL or stream retention can hide them. Then disable the stream event source mapping and other workers; verify no active invocations, backlog or concurrent writers.
3. Enforce an independent explicit deny on table writes by all but the maintenance role, including AppSync, old and newly created worker roles, batch, transaction and PartiQL paths. Cover the whole window, even if deployment recreates roles or re-enables triggers. Fence direct worker invocations too. Test denial from old client and worker paths without altering production records. Confirm stable scans and write metrics. DynamoDB TTL can still delete expired requests.
4. Drain existing broad subscriptions: block reconnects, invalidate old access and verify disconnection or wait out the documented maximum connection lifetime from the last possible admission. Token expiry alone is insufficient. No new writers or event delivery while old listeners could receive data. If any part of the fence cannot be proved, stop before migration or merge.

## Inventory, back up and prove recovery

Run one action at a time. From the checkout root use `node scripts/library-migration/cli.ts --aws ACTION "$work" ["$pin"]`. Only `inspect` omits the pin. For each approved action set `TINCAN_FENCED_ACTION` to its exact name and `TINCAN_FENCED_UNTIL` to a future ISO instant with zone within two hours. These acknowledge the external fence; **they do not create or verify it**. Check it again before each step and before renewing a window. The CLI rechecks account, stack membership, table identities and pool membership each invocation. Keep its reports and all local files private; snapshots contain raw records. Protect the approved checksum independently from the working directory.

1. **`inspect`**: dry-run only. Compare counts with the known library, including books, queue and episode inventory. Inventory pages use consistent base scans and compare all active, fully projected secondary indexes, including sparse Latest and the feed index. The CLI checks normalized unique feeds, model timestamps, episode ID derivation, state parents, canonical UTC millisecond clocks when present, bare book hashes, request outcomes, feed links and one-day expiry in seconds. It reports dangling optional category references separately; these mean Other, not a reason to rewrite data. Stop on mixed owners, stale indexes, unexplained empty data, pending work, invalid clocks or unexpected references. Investigate rather than relaxing checks.
2. **`backup`**: pass the reviewed `inspect` SHA-256 as `$pin`. This repeats inventory and refuses drift or overwrite. It writes and reads back `original.json`, the canonical full record export bound to the target and subject. Preserve an independent encrypted copy and verify its SHA-256. If TTL intervened before backup, account for it and review a new dry run; never replace an active migration baseline.
3. Also take **six native on-demand backups** while frozen. For each table run `aws dynamodb create-backup --table-name "$table" --backup-name "$unique"` in the verified account and region. Record each ARN privately; use `describe-backup --backup-arn "$arn"` to verify source, status `AVAILABLE`, retention and encryption access. Backups do not form a consistent cross-table transaction. Keep the fence throughout.
4. Restore each ARN to a distinct empty, isolated name. **Capture the creation response immediately**: `aws dynamodb restore-table-from-backup --target-table-name "$copy" --backup-arn "$arn" --query TableDescription --output json > "$work/$model.restore.json"`. Keep copies inaccessible to production readers, triggers and writes. DynamoDB drops `RestoreSummary` after completion. If the response lacks `TableId` or `RestoreSummary`, capture `aws dynamodb describe-table --table-name "$copy" --query Table --output json` while still creating. If missed, stop and arrange another isolated restore; never reconstruct a receipt.
5. Check the source table and backup ARNs against the approved inventory. Assemble private `restored.json` mapping **each** model name to its unedited response object from step 4. Wait for active tables and indexes. **`check-restore`** binds the recorded restore to its active table by immutable ID and ARN, verifies the available backup against the original table ID, and compares indexes and every record against the pinned export. Success writes `restore-checked` once; both write actions require this receipt. Never manufacture it. Reconcile any TTL difference independently before proceeding.

## Cut over, still fenced

1. With deployment approval and release hold verified, merge/deploy the matching server and phone change together. Check the deployed commit marker, `amplify_outputs.json` hash and actual backend configuration. Confirm unchanged pool, API and physical table IDs, no exposed subject, scoped authorization and correct configuration. Recheck the independent fence, triggers and roles. Stack completion and updated resolver templates do not prove that every serving node has switched. Keep the fence through propagation. Probe fresh connections for consistent entitlement, direct and list reads, and all three book subscriptions; any contradictory result keeps access closed. **`verify-original`** must pass before the first write.
2. **`apply`** and **`verify`** require an active, fully projected `byOwner` index keyed only by `owner` on every table. These new indexes are not prerequisites for a pre-deployment backup or restore rehearsal. The preflight compares every key against the pinned backup or its exact migrated form. Only ownership and Episode listing change, using conditional `UpdateItem` against the prior fields and labels, never a request `INSERT`. Check successful after-images and the final full comparison. A stop may leave a prefix migrated. Do not refreeze a new baseline. Inspect the cause under the fence. After an ambiguous response, interruption, expiry race or propagation delay, compare actual state and resume the same action with the same pin only when safe. No automatic conflict overwrite.
3. **`verify`**, then **`apply`** again: require zero changes, no unexpected, missing, wrong-owner or unlabelled records, and matching digests. Compare counts to the baseline. Each canonical per-row SHA-256 covers all attributes, including unknown fields and numeric strings, against the exact expected image. Reconcile `dataDigest`, `ttlRemoved` and `ttlDigest` privately. Only an absent settled request whose original expiry has passed can count as removed. Confirm those IDs against independent TTL deletion evidence; elapsed time alone is not proof. Never recreate expired jobs. Recheck all indexes after convergence, including owner partition, newest 50 by date and no undated or stale global entries.
4. Under a narrow read-only maintenance exception for the verified original listener, check authenticated ownership proof, lists, nested episodes, ordering, queue, positions, book winners, request outcomes and old-client denial. Never let old clients use shared caches across accounts. Expire unsafe TestFlight builds and verify they cannot still access or switch accounts. If legacy clients cannot be excluded, keep access closed.
5. Only after verification and separate release approval allow the matching signed `main` build. Match its commit and outputs to the live marker, verify processing and distribution scope. Upgrade the original iPhone **in place**, without sign-out, uninstall, clearing storage or losing unsent work. Check quarantine before identity proof, one-time verified import, complete library, downloads, listening changes, books and same-owner relaunch. Keep submissions from other accounts disabled. Coordinate first writes with fence removal so pending changes can sync; confirm same-owner conflict winners and no missing changes. Re-enable only verified owner-scoped workers, stream `INSERT` filtering and hourly schedule, checking for drift, duplicate ingest, errors, queues and alarms. Remove temporary exceptions, clear operator environment, secure backups and dispose of rehearsal copies under the approved retention policy.

## Abort and recovery

- **Before any new writes**, with one proven original listener: keep or restore the fence and release hold. Preserve a separate snapshot of the current state. `rollback` with the original pin conditionally restores only the two labels to their exact earlier values or absence. Run `verify-original` and repeat `rollback` for zero changes. Check graph, digests, TTL evidence, indexes and job ledger. Only a compatible single-listener backend and client under restricted original-only access can use this state. Never start a signed build during rollback. A Git revert alone cannot restore the records or phone storage.
- **Corruption, missing records or failed conditional rollback**: never force overwrites or repoint `target.json`. Use independently verified restored tables under an approved, rehearsed controlled remap. Keep originals for comparison. Rebind infrastructure ownership, AppSync data sources, worker table references, index ARNs, IAM and stream mappings together under the fence. Verify keys, counts and full digests, encryption, TTL, PITR, deletion protection, capacity and alarms. A restore creates new tables, not a replacement in place. Do not attach consumers during copy or replay old request inserts. Reconcile the drain ledger and attach fresh stream consumption at the verified clean boundary before admitting writes. Recheck isolation before lifting the fence.
- **After new writes**, even from the original phone: preserve later changes first. Once multiple users can write, never run single-listener rollback, revert to shared authorization or restore a stale snapshot over active data. Fence, preserve per-owner deltas and pending work, and forward-fix or reconcile under owner rules with separately reviewed recovery and verification.

## Invitations are a later decision

Only after isolation and original-owner upgrade checks pass: obtain explicit approval for the recipient, Cognito account and invitation, external TestFlight submission and invitation. Use private email distribution, not a public link, AWS access or a team role. Confirm external eligibility and Apple's first external beta review; provide isolated review access if required, never the original credentials. The invitee chooses a password, starts with an empty podcast library, and gets no audiobook access. No public signup.
