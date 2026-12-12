# 01: Connect Audiobookshelf and browse the library

**What to build:** Connect TinCan to the owner's Audiobookshelf library on Thor. Browse the selected library, refresh it and recognize previously loaded books while the server is unavailable. Opening a book's details gives the owner a way to verify the recording before playback is available.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

**Spec stories:** 1–10, 34. Ticket 04 adds saved places to the cached shelf.

- [ ] Library offers Podcasts, Audiobooks and In Progress in that order. Keep all five bottom tabs, Latest on fresh launch, valid screen restoration and existing fallbacks. Podcast management remains under Podcasts.
- [ ] Settings and the unconnected shelf lead to the same connection flow. A listener with access to the selected book library can sign in through the standard Audiobookshelf login and return after relaunch. No admin rights, permanent API key or new Amplify secret are required.
- [ ] Use native credential entry and iOS Keychain for refresh credentials, accessible after first unlock for background playback. Restrict authenticated requests to the configured HTTPS origin. Reject unsafe redirects. Keep secrets out of React state, URLs, AWS, snapshots and the playback log.
- [ ] Fetch every catalog page on connection or refresh. Show the chosen library's books in a cover grid with readable artwork fallbacks, title, author and duration. Book details distinguish editions and identify unsupported items.
- [ ] Give each recording a stable, opaque ID derived from source identity and item ID. Reconnecting on a fresh device reproduces it. Renaming a book or changing its temporary stream address leaves it intact.
- [ ] Distinguish empty, disconnected, expired and unreachable states. Offer the appropriate connection or retry action. Retain cached titles and covers through a transient outage without promising offline playback.
- [ ] Disconnect clears the Audiobookshelf session, cancels pending requests and removes cached catalog data without signing out of TinCan. TinCan sign-out also clears book access. Late responses cannot restore a disconnected library.
- [ ] Test the complete app across sign-in, pagination, refresh, relaunch, restoration, missing art, outages and disconnect using the existing fake bridge. Add Swift coverage for credential lifecycle, origin checks and redaction. Use synthetic catalog data and preserve podcast Library tests.
