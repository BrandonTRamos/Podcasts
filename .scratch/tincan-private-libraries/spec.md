# TinCan private libraries for internal TestFlight listeners

Status: ready-for-agent

## Problem Statement

I want to give another person TinCan through TestFlight without giving them my podcasts or changing how I listen. Today, a second login opens the same library. Either person could see private feed addresses, change the other's queue or unsubscribe them both. Downloads can also survive sign-out on a shared iPhone.

## Solution

Keep one iPhone app and one backend. Give each invited listener a TinCan account with a private library. Keep my existing login and carry over my library where possible. A new listener starts with an empty library and can follow the same shows independently.

Use internal TestFlight testing for trusted listeners. Keep the current screens, manual account creation and listening features. Verify isolation before inviting anyone.

## User Stories

### Upgrade and access

1. As the original listener, I want to keep my login, so that I can open the upgraded app without setting up a new account.
2. As the original listener, I want my subscriptions, categories, favorites and ordering carried over where possible, so that I can keep my familiar library.
3. As the original listener, I want my saved episodes, queue, played flags and positions preserved, so that I can resume listening after the upgrade.
4. As the original listener, I want my downloads, preferences and pending listening changes recognized on my phone, so that upgrading does not act like signing out.
5. As the original listener, I want to know what could not be carried over, so that I can re-add any missing shows.
6. As the administrator, I want to create each TinCan account manually, so that I decide who can sign in.
7. As an invited listener, I want to sign in with my own email and password, so that I never need the administrator's credentials.
8. As a new listener, I want an empty library and the usual defaults, so that I can choose what to follow without seeing anyone else's activity.

### Independent listening

9. As a listener, I want search results and subscription badges to reflect my library, so that I can discover and follow a show someone else already follows.
10. As a listener, I want to subscribe by feed address or OPML import, so that only my own existing subscriptions count as duplicates.
11. As a listener, I want private feed addresses and subscription results kept within my account, so that another listener cannot use my access to a paid show.
12. As a listener, I want to organize shows into categories and favorites in my own order, so that another person's edits leave my arrangement intact.
13. As a listener, I want Latest and feed refreshes to reflect my subscriptions, so that I see new episodes from my shows only.
14. As a listener, I want to search a show's archive and keep an older episode, so that I can add it without changing another listener's episode list.
15. As a listener, I want Recently Added, In Progress and my queue to reflect my choices, so that two people can listen to the same episode in different ways.
16. As a listener, I want my place and played status to follow me across my devices, so that another listener's playback cannot move my position.
17. As a listener, I want to unsubscribe independently, so that the other listener keeps their show, saved episodes, queue and listening state.
18. As a listener, I want published chapters and transcripts to respect my access to an episode, so that private material stays private.
19. As a listener, I want to connect my own Audiobookshelf account, so that another TinCan login cannot use my connection or browse my cached shelf.
20. As a listener, I want my audiobook position and finished status saved separately, so that two listeners can play the same recording independently.

### Offline use and switching accounts

21. As a listener, I want to play my downloaded episodes offline after a relaunch, so that a failed session renewal does not cost me my downloads.
22. As a listener, I want offline listening changes sent only to my account, so that reconnecting later cannot change someone else's queue or position.
23. As a listener, I want explicit sign-out to stop playback and clear my local data, so that I can hand over the phone without exposing my library.
24. As a listener, I want my synced library to survive sign-out, so that I can recover it by signing back in.
25. As the next listener on a phone, I want only my downloads, preferences and playback controls available, so that a late download or background action cannot bring back the previous listener's audio.

### Distribution

26. As the administrator, I want to invite a trusted person through internal TestFlight, so that I can distribute TinCan without external beta review.
27. As the administrator, I want the listener's App Store Connect access limited to TinCan, so that I can keep my other apps and signing resources private.
28. As the administrator, I want to keep receiving experimental builds, so that I can test changes before sharing them.
29. As an invited listener, I want only releases from main offered automatically, including scheduled builds, so that I can keep using TinCan without receiving experimental updates.

## Implementation Decisions

### Ownership and synchronization

- Follow ADR 4. Keep Cognito sign-in, the existing Amplify backend and one private library per TinCan account. Derive ownership from the authenticated identity. A client cannot select or transfer ownership. Keep public sign-up and guest access disabled.
- Enforce ownership on podcasts, categories, episodes, listening state, book state and pending subscription requests. Cover direct reads and writes, relationships, indexes, pagination and live updates. A known record ID must convey no access. Keep records with missing or ambiguous ownership inaccessible to listeners.
- Treat a subscription as belonging to one listener. Check for duplicates within that library during subscription and background ingestion. Preserve ownership through retries. Scope Latest by listener before applying the existing date order and limit. Keep public directory results and podcast previews available without disclosing another listener's membership.
- Check access in privileged handlers before fetching a private resource or changing data. Cover feed refresh, archive search, keeping episodes, published chapters, transcripts and unsubscribe. Hourly refresh continues across libraries, with each result written to the correct subscription. Unsubscribing removes only that listener's records. Keep sensitive addresses out of logs.
- Apply ADR 1 independently for each listener and episode or recording. Keep the existing device-time conflict rule and offline reconciliation. Two listeners using the same recording ID must be able to save different positions.

### iPhone app

- Retain the native player and iPhone-only client from ADRs 2 and 3. Keep the existing navigation, appearance and controls. Preserve the distinction between device preferences and data that already syncs.
- Bind cached library data, restored screens, playback, preferences, downloads, audiobook access and queued changes to the active account. Stop old observers and prevent late responses, background transfers and native playback events from entering a new session.
- Explicit sign-out stops playback, clears local library data, preferences, pending changes and downloaded files, and disconnects Audiobookshelf. Do not expose the previous session if cleanup is interrupted. Preserve synced cloud data.
- Offline use and session expiry retain downloads for the same listener. If a different account signs in after expiry, apply the same isolation as an explicit switch before opening its library.

### Migration and release

- Verify the original account before assigning existing cloud records or adopting legacy device data. Preserve existing relationships, identifiers and listening timestamps where possible. Never assign unowned data to the first account that signs in. A repeated migration must leave owned data intact.
- Skip a separate migration backup. Check what carried over and report gaps to the original listener. Re-adding missing subscriptions is acceptable. Do not deliberately reset the library.
- Keep administrator-created accounts with permanent passwords. A TestFlight invitation grants no access to a TinCan library. Document how to verify the migration, create a TinCan login and invite a trusted listener through App Store Connect and TestFlight.
- Use the App Store Connect Marketing role limited to TinCan, without reports or signing resources. Keep the administrator's existing all-builds group. Disable automatic inclusion of every upload in a separate internal listener group. Have the release workflow add only successfully processed main builds to that group, including scheduled releases. Keep ticket builds out of the listener group.
- Verify isolation before onboarding another person. Older clients must have no way to bypass the backend's ownership checks. Do not make the previous shared-library build available to the listener group.

## Testing Decisions

Test observable behavior through the existing app, backend and release boundaries. Assert what each listener can see, play, change and recover after relaunch. Check the unaffected account after each action. Avoid coupling tests to component structure, internal calls or a particular storage layout.

1. **App and native behavior.** Follow the iPhone session, offline, listening, download and audiobook tests. Drive the full app with Testing Library and the existing service assembly. Reuse the fake native bridge across launches. Exercise upgrade, offline replay, expiry, explicit sign-out, interrupted cleanup and late events after switching accounts. Replace the existing expectation that downloads survive explicit sign-out. Preserve coverage for offline playback after expiry. Extend the Swift download store and stored listening change tests where native behavior changes.
   - **Download isolation (05).** The app with a persistent fake iPhone checks badges, lists, playback, queue advancement and account changes. The Swift download store checks file retention, removal and delivery of late transfers using temporary directories. Actual background delivery and lock-screen playback need a phone.
   - **Audiobook isolation (06).** Exercise the app on one persistent fake iPhone, native shelf and playback with fixture HTTP, and the book state API and handler with synthetic identities. Check account switching, late saves and renewals, independent places for one recording and reconnection. These boundaries do not establish real AppSync or device isolation.
2. **Backend handlers.** Follow the feed ingestion, refresh, unsubscribe and feed secrecy tests using fixture feeds, fake HTTP and the existing feed store. Exercise two listeners following the same feed, duplicate requests within one library, independent retention of older episodes, scheduled refresh and private file access. Confirm one listener's unsubscribe leaves the other's data intact.
3. **Migration and real authorization.** Use a test backend with two signed-in accounts and synthetic data. Start with a single legacy library, migrate it to the verified account and repeat the migration. Verify that the second account starts empty even if it signs in first. Check both directions through the authenticated API, including reads, writes, deletes, live events, private feed operations and book positions. Confirm that neither account can alter or read the other's records. A client-side fake alone cannot establish backend isolation.
4. **Release checks.** Extend the existing build and deployment tests with simulated release inputs. Check that main and scheduled releases reach the listener group, ticket builds stay with the administrator and failed uploads never distribute a different build. Verify actual group membership and build selection in App Store Connect before inviting a listener.
5. **One iPhone.** Use two test accounts on the same phone. With the first, subscribe, download, queue and play an episode. Sign out and sign in as the second. Check for an empty library, no previous downloads, player, preferences or audiobook access. Follow the same show, play it to a different position and unsubscribe. Sign back into the first account and confirm its synced queue and position remain, with the signed-out downloads removed.

Run the existing client, backend, build and Swift regression suites. Record the build tested, migration discrepancies and any checks that could not be completed. Keep credentials, account identifiers and private feed addresses out of the repository.

## Out of Scope

- First-login password setup, self-service password recovery, public registration or account management screens.
- Shared libraries, sharing controls, profile pickers, UI redesigns or new listening features.
- A separate migration backup, external TestFlight distribution, Apple review credentials or a public App Store release.
- New clients, changes to Audiobookshelf server permissions or changes to how audio is hosted.

## Further Notes

Internal testing grants trusted listeners some App Store Connect permissions beyond installation. The administrator should confirm the TinCan-only restriction before sending the invitation. Access to TinCan data remains a separate decision enforced by the app's backend.
