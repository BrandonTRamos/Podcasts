# 01: Private podcast libraries

**What to build:** Let each listener sign in to a private library, follow a show and organize it independently. Two listeners can follow the same feed without learning about each other's subscriptions.

**Blocked by:** None (can start immediately)

**Status:** done

**Spec stories:** 7, 8, 9, 10, 11, 12

- [x] Keep the existing email and password sign-in. A newly created account opens an empty library. Public sign-up and guest access remain disabled.
- [x] Use the authenticated TinCan identity for podcasts, categories and subscription requests. Enforce ownership on direct operations, relationships, paginated lists, indexes and live updates. Refuse ownership changes and hide records with missing or ambiguous ownership.
- [x] Search, charts and public previews remain available. Subscription badges, feed address entry and OPML import recognize duplicates only within the active library.
- [x] Carry the requesting account through background ingestion and retries, including the initial episode association. Concurrent requests for the same feed produce one subscription per listener. Private feed addresses, pending requests and outcomes remain private and sensitive addresses stay out of logs.
- [x] Changing a category, a favorite or the order of shows affects only the current listener. A listener cannot attach a show to another account's category.
- [x] Exercise the full app and handler tests with two identities, one shared feed and one private fixture feed. Check both accounts after each action, including delayed ingestion and retried requests. Leave legacy data intact for ticket 08.

## Comments

Agreed test seams from the spec and this ticket, before implementation:

- Exercise AppSync and stream handlers over one fake feed store and fixture HTTP. Check both listeners' subscriptions, badges, organization, requests and episodes after delayed and competing writes. This cannot prove AppSync authorization.
- Drive the full iPhone app with Testing Library and the service assembly to check what each listener sees during import and organization. Device switching and offline recovery belong to 04.
- Verify generated model access, relationships, pagination and live updates with signed-in synthetic accounts on the test backend in 08 and 09. No live deployment in 01.

### Ownership conventions for dependent tickets

- Use the Cognito user pool `sub`, the same value as the app's `getCurrentUser().userId`. In AppSync handlers extend `ListenerEvent` and call `listenerIdOf(event)` from `amplify/data/listener.ts`. It checks the identity and its signed claim. Never accept a listener argument. In handler tests use `identityOf(sub)` from `amplify/test/feedHandlers.ts`.
- Store a single `listenerId` string. It is nullable only for legacy rows. The model rule `allow.ownerDefinedIn('listenerId').identityClaim('sub').to(['read'])` controls client reads and subscriptions. Mutate through IAM-backed handlers with the full model result so live filters can see the listener. Never include ownership in client-editable changes.
- IAM bypasses the model rule. `hasListener(row)` checks the shape only. Compare `row.listenerId` with the caller before fetching private content, changing anything or returning data. Check both sides of a reference. Use `listPodcasts(listenerId)` for one library. Only the scheduled refresh should omit the argument. Follow all page tokens, even after an empty filtered page.
- New subscription IDs hash the listener, a NUL separator and the normalized URL. `sourceRequestId` identifies retries after a successful insert. The feed lookup still supports migrated podcasts with their original IDs. Keep those IDs, copy verified ownership onto related rows, and explicitly requeue valid migrated pending requests in 08. Changing an existing row does not trigger the INSERT-only stream.
- 02 owns Latest partitioning and privileged feed/file checks. Pass the podcast record to `storeEpisodes` or `storeEpisode` for initial, refreshed and kept episodes. 03 owns listening state and unsubscribe. 04 owns device sessions. Migration and real two-account API checks remain in 08 and 09. This branch alone is unsafe for onboarding.

### Verification

- Red then green through the handlers and full app. Two listeners followed the same show independently. Tests covered a private fixture, delayed and competing requests, a lost outcome write during OPML import, identity conflicts, badges on a cached chart, organization and unowned legacy records.
- Node 24 clean install with unchanged lockfile, lint, typecheck, 1,041 tests in 75 files and the iPhone client build passed. Local CDK synthesis passed. The generated resolvers for Podcast, Category, SubscribeRequest and Episode filter reads and live events by sub and deny direct user-pool writes. The synthesized auth resources disable self-registration and guest access.
- No deployment, migration, real accounts, physical device checks or invitations. The local checks do not prove isolation on a deployed API. This ticket's status applies to the integration run until merged into main.
