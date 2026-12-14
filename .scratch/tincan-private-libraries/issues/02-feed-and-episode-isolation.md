# 02: Feed and episode isolation

**What to build:** Keep each listener's episode lists, refresh results and saved archive episodes private, including when two listeners follow the same show.

**Blocked by:** 01: Private podcast libraries

**Status:** done

**Spec stories:** 11, 13, 14, 18

- [x] Only the owning account receives its episodes through direct requests, podcast relationships, paginated indexes and live updates. Apply ownership before ordering and limiting Latest so another listener's episodes cannot displace the listener's newest 50.
- [x] Manual refresh checks the caller's access before fetching the feed. Only the trusted scheduled refresh can refresh every library. Each subscription receives its own new episodes, metadata and errors.
- [x] Search and keep an older episode in one library without adding it to the other. Refreshing both subscriptions preserves that difference.
- [x] Check ownership before fetching an archive, published chapters or a transcript. A foreign identifier returns no private content and triggers no private fetch. Keep feed and file addresses out of diagnostics.
- [x] Use fixture feeds and app tests to cover overlapping shows, distinct shows, live changes and more than one page of results. Exercise refresh failures, retry and requests for another account's episode.

## Comments

### Agreed public test seams

- Drive the feed and file handlers through fixture HTTP and one fake feed store. Compare both libraries after manual and scheduled refresh, failure and retry, archive search and retention, and file requests. Check that denied requests make no private HTTP request. This cannot prove deployed IAM or AppSync behavior.
- Exercise the full iPhone app with Testing Library and the service assembly at the Amplify boundary. Check the newest 50, paginated results and live changes with overlapping and distinct subscriptions. This covers the client, not device account switching (04).
- Inspect locally synthesized model authorization and scheduling. Real two-account direct reads, relationships, indexes, mutations and live events require the synthetic test backend in 08 and 09.

### Implementation and migration

- The date index keeps its current keys. Trusted writes set `listing` to the same Cognito sub as `listenerId`. The app requests that partition in descending date order and follows page tokens up to 50. The Episode model rule from 01 independently restricts access to the authenticated listener.
- Manual refresh, archive search and retention check the subscription before fetching. File queries check both the episode and its podcast. Only the fixed Scheduler payload runs the hourly refresh. An empty ID or an incomplete event cannot trigger that run.
- For 08, keep the original episode ID, podcast ID and publication date. After verifying the parent subscription and original account, set both `listenerId` and `listing` to its sub in the same write, including saved older episodes outside the refresh window. Leave missing dates absent. Report conflicts and missing parents without assigning them. Reads no longer repair the index. Existing clients querying `latest` cannot see migrated entries through that index.
- For 08 and 09, try both directions on a test backend, including forged partition keys, filtered pages, relationships, direct writes and all three live event types. Verify hourly delivery and manual refresh with different subscriptions to one feed. No live deployment, data migration, device check, account creation or invitation here.

### Local verification

- Red then green for foreign and empty refresh requests, incomplete schedule events, archive access and retention, private files, unintended writes during denied reads, listener-specific index writes and paginated Latest with live changes. The existing secrecy tests cover feed and file addresses in errors and logs.
- Local sandbox CDK synthesis succeeded. Inspected the generated hourly schedule input and asynchronous mutation payload, plus the Episode read, relationship, date index, mutation and live authorization templates. These checks do not establish deployed authorization.
- Node 24 clean install, lint, typecheck and iPhone client build passed. The full suite passed with six workers (1,087 tests in 80 files) after timeouts during a concurrent CDK synthesis. No native code changed. This status is for the integration run until merged into main.
