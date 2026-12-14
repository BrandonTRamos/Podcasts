# Private libraries: server and data client

One admin-managed Cognito pool, no self-registration or unauthenticated identities. `owner` is the pool's `sub`, never an email, username, client argument or first-login claim. This separates listeners, not the AWS administrator from stored data.

## Upgrade contract

* Keep all six tables, their `id` keys and existing indexes. Add `byOwner` (partition: `owner`) to Podcast, Episode, Category, EpisodeState, SubscribeRequest and BookState. Sandbox synthesis must also disable replacement on index changes and destructive schema updates. Confirm the deployed names match Amplify's `<Model>-<API ID>-NONE` convention used by the function grants. Reject any change set replacing the pool or tables.
* Before serving traffic, label every verified legacy row with the original subject. Set `Episode.listing` to that same subject on every episode. Do not fabricate a `publishedAt` for undated episodes. Preserve podcast IDs, `episodeId(podcastId, guid)`, state IDs, timestamps, expiries and references. Do not replay historical request inserts or invent attempts for them. Pre-existing rows need no `revision`.
* Set **server-side** `TINCAN_LEGACY_SUB` at backend synthesis only, after privately verifying the original account. It configures resolver guards and the two library functions. Keep synthesized infrastructure private; never copy this value to app outputs, client configuration or logs. Missing means no entitlement. Invalid nonempty configuration fails synthesis. The authenticated, argument-free `legacyOwner: Boolean!` answers only for the caller.
* Audiobooks are **original listener only**, including reads, subscriptions, writes and sync. This supersedes the proposal to namespace guest recording keys. Use the original bare lowercase SHA-256 recording IDs, never a new key or guest prefix. Independent book-service credentials confer no entitlement.

These changes do not migrate data, disconnect existing subscriptions or fence old builds. Before a cutover, block old clients and writers independently, drain jobs and old connections, pause triggers, back up and verify recovery. Reconcile all records and index contents under that fence. Never admit another listener until the matching phone upgrade, isolation checks and recovery rehearsal pass. Reverting code alone cannot restore data.

## Trust boundaries

`amplify/data/resource.ts` grants owner reads only. `resolvers.ts` checks the authenticated subject, returns null for missing or foreign keys, queries `byOwner` for each list page and rejects a foreign Latest partition. Generated relationship and subscription pipelines apply owner authorization. The feed URL index remains for compatibility but has no public query. Latest reads the newest 50 dated episodes in the caller's partition and pages past deletions still visible in the index.

The phone uses `addCategory`, `renameCategory`, `removeCategory`, `arrangePodcast`, `saveEpisode`, `saveBook` and the feed operations. No phone may use generated model mutations, including conditional writes. Backend functions sign only their granted mutation fields with IAM. The internal request supplies the trusted subject and, where needed, an attempt or field-presence marker. Never grant the internal path to app identities. `write-model` commits a conditional DynamoDB transaction, returning the complete row through AppSync. `internal.ts` selects every scalar including owner for delivery to observers, even on delete. Keep those selections current when extending models.

Writes compare owner and revision, including the first edit of a legacy row. They check the category on assignment and the active podcast and matching episode on a listening save. Removing a category may leave the existing optional reference, which still means Other. Per ADR 1 the later device `changedAt` wins, not the higher position. Equal times permit a rewind. An older submission receives the stored winner. Omitted fields survive; explicit null removes queue or added time. Server `updatedAt` orders committed versions.

Each user function binds a store to the verified caller. Only public chart listings are shared between calls. Directory membership is calculated afresh. Private feed and episode-file lookups precede any fetch. Preview stores nothing. Consistent, paginated, owner-filtered table scans handle deduplication and deletion where eventual indexes might miss a recent write. They cost reads across the table; monitor capacity as libraries grow.

A normalized feed and subject hash to one request slot. Concurrent starts share a pending attempt. The opaque request handle contains the slot and random attempt; the client watches the attempt and reads the slot consistently to cover missed events. A replacement requires a new INSERT. The worker compares the stream image with the live attempt, ignores expired jobs, and atomically claims the pending request with podcast creation. Replays validate the claimed podcast and URL. Requests expire after a day. A deletion marker blocks new children before both cleanup sweeps; retry an interrupted unsubscribe to finish. Only `hourly` enumerates all podcast IDs and owners. `refreshPodcast` always requires one nonblank ID and rechecks ownership in the asynchronous handler.

## Phone binding

Create `amplifyServices(onLatestFailed, { owner, current })` anew for each verified session. `current()` must become false permanently for that generation before teardown. Unsubscribe every observer. An unbound service is for authentication only. The adapter checks the access-token subject around credential resolution, pins that token to a single HTTP attempt and rejects obsolete responses. Amplify receives a checked header provider for live subscriptions. Keep the identity pool out of app configuration. `isLegacyOwner(owner)` checks the token subject and calls `legacyOwner` online; verify the session is still current after awaiting it. An error is not proof. Never start book services or adopt unlabelled data without positive proof.

## Disposable two-account check

**Opt-in, destructive, not a CI step.** Use only an approved empty sandbox with its own pool, API and tables. The check creates and deletes data, fetches a feed and leaves fixture rows for inspection. Never point it at production. Use Node 24 with the locked dependencies. Supply these through the isolated runner, never through command-line token arguments, source control or printed logs:

* `TINCAN_CHECK=disposable`, `TINCAN_SANDBOX_OUTPUTS` (the sandbox's generated outputs file), `TINCAN_SANDBOX_API_ID` (independently verified API ID).
* `TINCAN_TOKEN_A` and `TINCAN_TOKEN_B`: fresh disposable Cognito access tokens from that pool. Configure the sandbox with A as its original listener, B as invited.
* `TINCAN_FIXTURE_FEED`: a controlled HTTPS feed without a fragment, containing at least 51 distinct dated episodes. No personal subscriptions or credentials.

Run `node --import tsx amplify/test/twoAccounts.ts`. The script checks the sandbox marker, exact endpoint, issuers, subjects and entitlement before writing. It checks anonymous denial, book restrictions, generated live events and `observeQuery`, duplicate subscriptions to the same feed, nested reads, pagination, Latest, category ownership, state conflicts and foreign operations in both directions. It requests refresh, unsubscribes, tries a stale save and resubscribes. Only stage summaries should be retained. A failure or timeout is inconclusive until investigated. Destroy the disposable environment after verification.

Separately exercise schedule execution, delayed stream retries racing deletion, reconnects and expiry, directory membership, OPML, the shared-phone switch and migration recovery. A local synthesis or mocked DynamoDB command cannot verify deployed IAM, VTL evaluation, actual events, timing or data preservation.
