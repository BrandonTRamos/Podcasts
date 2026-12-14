# 01: Private podcast libraries

**What to build:** Let each listener sign in to a private library, follow a show and organize it independently. Two listeners can follow the same feed without learning about each other's subscriptions.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

**Spec stories:** 7, 8, 9, 10, 11, 12

- [ ] Keep the existing email and password sign-in. A newly created account opens an empty library. Public sign-up and guest access remain disabled.
- [ ] Use the authenticated TinCan identity for podcasts, categories and subscription requests. Enforce ownership on direct operations, relationships, paginated lists, indexes and live updates. Refuse ownership changes and hide records with missing or ambiguous ownership.
- [ ] Search, charts and public previews remain available. Subscription badges, feed address entry and OPML import recognize duplicates only within the active library.
- [ ] Carry the requesting account through background ingestion and retries, including the initial episode association. Concurrent requests for the same feed produce one subscription per listener. Private feed addresses, pending requests and outcomes remain private and sensitive addresses stay out of logs.
- [ ] Changing a category, a favorite or the order of shows affects only the current listener. A listener cannot attach a show to another account's category.
- [ ] Exercise the full app and handler tests with two identities, one shared feed and one private fixture feed. Check both accounts after each action, including delayed ingestion and retried requests. Leave legacy data intact for ticket 08.
