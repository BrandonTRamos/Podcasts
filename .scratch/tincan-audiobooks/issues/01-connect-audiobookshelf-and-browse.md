# 01: Connect Audiobookshelf and browse the library

**What to build:** Connect TinCan to the owner's Audiobookshelf library on Thor. Browse the selected library, refresh it and recognize previously loaded books while the server is unavailable. Opening a book's details gives the owner a way to verify the recording before playback is available.

**Blocked by:** None (can start immediately)

**Status:** done

**Spec stories:** 1–10, 34. Ticket 04 adds saved places to the cached shelf.

- [x] Library offers Podcasts, Audiobooks and In Progress in that order. Keep all five bottom tabs, Latest on fresh launch, valid screen restoration and existing fallbacks. Podcast management remains under Podcasts.
- [x] Settings and the unconnected shelf lead to the same connection flow. A listener with access to the selected book library can sign in through the standard Audiobookshelf login and return after relaunch. No admin rights, permanent API key or new Amplify secret are required.
- [x] Use native credential entry and iOS Keychain for refresh credentials, accessible after first unlock for background playback. Restrict authenticated requests to the configured HTTPS origin. Reject unsafe redirects. Keep secrets out of React state, URLs, AWS, snapshots and the playback log.
- [x] Fetch every catalog page on connection or refresh. Show the chosen library's books in a cover grid with readable artwork fallbacks, title, author and duration. Book details distinguish editions and identify unsupported items.
- [x] Give each recording a stable, opaque ID derived from source identity and item ID. Reconnecting on a fresh device reproduces it. Renaming a book or changing its temporary stream address leaves it intact.
- [x] Distinguish empty, disconnected, expired and unreachable states. Offer the appropriate connection or retry action. Retain cached titles and covers through a transient outage without promising offline playback.
- [x] Disconnect clears the Audiobookshelf session, cancels pending requests and removes cached catalog data without signing out of TinCan. TinCan sign-out also clears book access. Late responses cannot restore a disconnected library.
- [x] Test the complete app across sign-in, pagination, refresh, relaunch, restoration, missing art, outages and disconnect using the existing fake bridge. Add Swift coverage for credential lifecycle, origin checks and redaction. Use synthetic catalog data and preserve podcast Library tests.

## Comments

### Implementation and verification, 2026-12-12

Implemented on the ticket branch for the integration run. The native connection uses the final HTTPS origin (including a nondefault port if needed), rejects redirects, and lets a listener select an accessible book library. Recording IDs hash the canonical origin and the server-wide item ID. The phone replaces the cached catalog only after a complete refresh. Artwork is cached when displayed. Support labels use catalog file metadata. Playback and saved places remain in later tickets.

- Passed on Node 24.24.0: `npm run check` (lint, type checks, 992 client, backend and build tests across 70 files) and `npm run sync:iphone` (build and Capacitor sync, no additional tracked iOS changes). The lockfile stayed unchanged.
- Seven complete-app tests exercise the fake iPhone bridge. The fake supplies the combined shelf. Swift tests drive the actual page requests, expanded metadata batches, authentication, redaction, stable IDs, cache recovery and late renewal after disconnect using synthetic responses.
- Linux Swift 6.1.2: parsed the changed Swift sources and ran 17 XCTest cases in a temporary harness (7 Audiobookshelf and 10 token item cases). The harness used FoundationNetworking, Swift Crypto in place of CryptoKit, and stand-ins for Apple Security constants and platform interfaces. The Xcode project parsed with the expected app and test target membership.
- Unrun locally: Xcode iOS compilation, the full macOS Swift suite, physical iPhone UI, snapshot and Keychain checks, and live server login or browsing. No production data, credentials, recordings or services were used.
