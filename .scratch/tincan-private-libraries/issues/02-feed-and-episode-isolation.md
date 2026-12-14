# 02: Feed and episode isolation

**What to build:** Keep each listener's episode lists, refresh results and saved archive episodes private, including when two listeners follow the same show.

**Blocked by:** 01: Private podcast libraries

**Status:** ready-for-agent

**Spec stories:** 11, 13, 14, 18

- [ ] Only the owning account receives its episodes through direct requests, podcast relationships, paginated indexes and live updates. Apply ownership before ordering and limiting Latest so another listener's episodes cannot displace the listener's newest 50.
- [ ] Manual refresh checks the caller's access before fetching the feed. Only the trusted scheduled refresh can refresh every library. Each subscription receives its own new episodes, metadata and errors.
- [ ] Search and keep an older episode in one library without adding it to the other. Refreshing both subscriptions preserves that difference.
- [ ] Check ownership before fetching an archive, published chapters or a transcript. A foreign identifier returns no private content and triggers no private fetch. Keep feed and file addresses out of diagnostics.
- [ ] Use fixture feeds and app tests to cover overlapping shows, distinct shows, live changes and more than one page of results. Exercise refresh failures, retry and requests for another account's episode.
