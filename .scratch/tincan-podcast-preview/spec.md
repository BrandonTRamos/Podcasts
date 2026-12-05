# TinCan: podcast preview and show descriptions

Status: ready-for-agent

Tickets: `issues/01` to `issues/04`. See "Order of work".

Vocabulary: see `CONTEXT.md` (**Web app**, **iPhone app**, **Listening state**, **Listening change**, **Chapter**, **Published chapters**, **Embedded chapters**, **Show-notes chapters**, **Transcript**).

## Problem Statement

In Search (both search results and top-shows charts), each podcast card shows only its artwork, title, author, and a Subscribe button. Tapping a card does nothing. To find out what a show is about, what its recent episodes look like, or how it sounds, I have to subscribe first and then unsubscribe if it is not for me.

Subscribed podcasts also show no show description on their own screen: TinCan never reads or stores a podcast's description from its feed.

## Solution

On both the **Web app** and the **iPhone app**:

- Tapping a podcast card in Search opens it: an unsubscribed show opens a **Podcast preview** screen; an already-subscribed show opens its normal podcast screen (replacing the separate `Open` button in Search with a `Subscribed` indicator).
- The preview screen shows the directory's artwork, title, and author immediately, then fetches the show's RSS feed through the backend to display its sanitised show description (clamped with a "More" toggle) and its newest 25 episodes.
- From the preview screen, I can read any preview episode's show notes and stream-play it ephemerally through the normal mini player and now-playing screen—with no saved listening state, queue, downloads, or persistence across app relaunch—and without touching native Swift code on the **iPhone app**.
- Subscribing from the preview screen swaps in place into the full subscribed podcast screen. Going back from either returns to Search with my search query, selected genre, and results preserved (and newly subscribed shows updated to `Subscribed`).
- Subscribed podcasts also store and display their show description (clamped with a "More" toggle), with existing subscriptions backfilled automatically on refresh.

## Language

New terms, used throughout (and added to `CONTEXT.md` when built):

- **Podcast preview**: A read-only view of an unsubscribed podcast fetched live from its public RSS feed, showing its description and recent episodes without adding it to the library.
- **Preview episode**: An episode listed in a **Podcast preview**. It can be read and streamed ephemerally, but has no stored **Listening state**, queue entry, download, published chapters, or transcript.

## User Stories

### Browsing and opening from Search

1. As the owner, I want to tap anywhere on an unsubscribed podcast card in Search (outside its Subscribe button) to open its preview screen, so that I can inspect a show before subscribing.
2. As the owner, I want to tap anywhere on an already-subscribed podcast card in Search to open its podcast screen, so that every card behaves consistently without needing a separate `Open` button.
3. As the owner, I want tapping Back from a preview screen—or from a subscribed podcast opened from Search—to return to Search with my search term, selected genre, and results intact, so that I don't lose my place while browsing.
4. As the owner, I want a show I subscribed to from its preview screen to appear as `Subscribed` when I navigate back to the preserved Search results, so that the list stays accurate without re-searching.

### Previewing a podcast

5. As the owner, I want the preview screen to show the show's artwork, title, author, and Subscribe button immediately from Search while its RSS feed loads, so that tapping a card feels instant.
6. As the owner, I want to read the show's description on the preview screen, clamped to a few lines with a "More" toggle, so that long descriptions don't push the episode list off-screen.
7. As the owner, I want to see the show's newest 25 episodes with their title, publish date, duration, Play/Pause control, and info button for show notes, so that I can judge the show's recent output.
8. As the owner, I want revisiting a show I just previewed (or returning from one of its episodes' show notes) to be instant, so that I don't wait for the feed to fetch again during the same session.
9. As the owner, I want a clear error message and a Retry button when a preview feed cannot be reached, is not a valid feed, or I am offline, so that I know what happened and can try again.

### Subscribing from a preview

10. As the owner, I want to tap `Subscribe` on the preview screen and have it transition seamlessly in place into the full subscribed podcast screen once subscribed, so that I immediately get favorites, categories, episode search, and full episode actions.
11. As the owner, I want Back from that newly subscribed podcast screen to still return to Search, so that my navigation path stays predictable.

### Ephemeral playback and preview show notes

12. As the owner, I want to tap a preview episode (or its play button) to stream it immediately in the mini player and now-playing screen, with normal speed, skip, seek, and lock-screen controls, so that I can sample a show before subscribing.
13. As the owner, I want to open a preview episode's show notes (from the preview list or from now playing) and tap timestamps to seek or start playing from there, so that preview episodes feel familiar.
14. As the owner, I want show-notes chapters (and embedded chapters on the **iPhone app**) to work while playing a preview episode, so that chapter navigation works where available without backend lookups.
15. As the owner, I want preview playback to leave zero trace in my library: no saved position or played state, no entry in In Progress, no queue/download/add/mark-played controls, and no restoration on app relaunch.
16. As the owner, I want subscribing to a podcast while a preview episode of it is playing to keep playback running uninterrupted, so that subscribing doesn't cut off what I am listening to.
17. As the owner, I want a preview episode that finishes playing to advance into my normal queue if one is queued, matching normal playback without requiring native iPhone changes.
18. As the owner, I want preview episode playback and timestamp seeks disabled with a clear offline notice when I am offline, while still letting me read cached descriptions and show notes.

### Show descriptions on subscribed podcasts

19. As the owner, I want subscribed podcast screens to display the show's description (clamped with a "More" toggle) below the header when the feed provides one, so that subscribed shows have the same context as previews.
20. As the owner, I want podcasts I am already subscribed to to gain their descriptions automatically on refresh without re-subscribing, so that my existing library benefits too.

### Safety and things that must not break

21. As the owner, I want show descriptions (from feeds, both on previews and subscribed podcasts) sanitised with the same untrusted HTML/text pipeline as episode show notes, so that a feed cannot run scripts or inject unsafe markup or links.
22. As the owner, I want the preview endpoint to accept only `http` and `https` feed URLs, require authentication, store nothing in DynamoDB, and redact URLs from errors and logs, matching the rest of the backend.
23. As the owner, I want preview feeds kept in memory for the session only and never written to device storage, so that they cannot crowd out my local library copy or unsynced listening changes.
24. As the owner on the **iPhone app**, I want ephemeral preview playback to require zero Swift changes and leave no orphaned native listening changes behind.

## Implementation Decisions

### Decided without discussion

These calls fill in details left open by the owner; each is small and easy to revise:

- **RSS description tag priority**: `parseFeed` reads `channel.description`, falling back to `channel['itunes:summary']` (trimmed; null if blank). When `description` and `itunes:summary` both exist, `description` is standard RSS and usually richer; `itunes:summary` is the fallback when `description` is absent or empty.
- **Clamping threshold**: Show descriptions clamp to 3 lines visually (CSS line-clamp) with a `More` / `Less` button shown only when the rendered content actually overflows (or exceeds a clear threshold, tested cleanly). If a podcast has no description (or its sanitised description has no text), nothing is rendered—no empty box or placeholder.
- **Preview episode cap and response budget**: `previewPodcast` returns up to the **25 newest episodes** (sorted newest first by `publishedAt`, preserving feed order for ties/undated items). Individual episode `showNotes` and show `description` are passed through as parsed, with a defensive cap on total payload size (e.g. truncating oversized notes past ~50 KB per episode or keeping total response well under AppSync's ~1 MB practical limit) so a pathological feed cannot blow up the response.
- **Session memory cache size**: `withSessionMemory` remembers the last **20** successful podcast previews keyed by normalised `feedUrl` (using the existing `rememberLatest` helper). Failures (`unreachable`, `notAFeed`, `invalidUrl`, network throws) are not cached so `Retry` always re-fetches.
- **Background view restoration (`VIEW_KEY`)**: On iOS, `SignedInApp` persists the active screen in `DeviceStorage` while hidden. Preview screens and preview episodes are ephemeral: if the app is hidden while on a preview screen or a preview episode's screen, `VIEW_KEY` falls back to `{ name: 'search' }` (never serialising preview episodes or show notes into `DeviceStorage`).
- **Feed title/author/artwork precedence on preview**: While loading, the preview header uses the directory's `title`, `author`, and `artworkUrl`. Once the RSS feed loads, keep the directory's metadata as fallback and prefer non-empty values from the feed (or keep directory artwork if feed omits it) so the header never flickers to blank.
- **Existing `Open` button in Search**: Removed. Already-subscribed cards show a `Subscribed` badge/label in the action slot, and tapping anywhere on the card opens `PodcastScreen`.

### Show descriptions in feeds and storage

- **`parseFeed` (`amplify/feeds/parseFeed.ts`)**:
  - `ParsedPodcast` gains `description: string | null`, read from `text(channel.description) ?? text(channel['itunes:summary'])`.
  - Raise `FEED_READER_VERSION` from `1` to `2`. As established by `refreshFeeds.ts`, any stored `Podcast` with `feedReaderVersion < 2` is fetched in full once (bypassing `ETag` / `Last-Modified`), updating the podcast record with its `description` and writing `feedReaderVersion: 2`.
- **Data schema (`amplify/data/resource.ts`)**:
  - `Podcast` gains optional `description: a.string()`.
- **Store & client mapping**:
  - `PodcastRecord` (`amplify/feeds/feedStore.ts`), `amplifyFeedStore.ts`, `amplify/test/fakes.ts`, `src/services.ts` (`Podcast.description: string | null`), `src/amplifyServices.ts` (`podcastFields` includes `'description'`), and `src/test/fakes.ts` all carry `description` (defaulting to `null` for records written before this change).

### Fetching a podcast preview

- **New AppSync query & Lambda (`previewPodcast`)**:
  - Dedicated function `amplify/functions/preview-podcast/` (`resource.ts`, `handler.ts`) and pure handler module `amplify/directory/previewPodcast.ts` (or `amplify/feeds/previewPodcast.ts`), registered in `amplify/backend.ts` and `amplify/data/resource.ts`.
  - Authenticated owner only (`allow.authenticated()`). Does not need DynamoDB table access—it reads the public RSS feed only and writes nothing.
  - Wrapped in `withUrlsRedactedFromErrors('previewPodcast', ...)` so feed URLs never leak into logs or thrown errors.
  - Uses `fetchFeed(feedUrl)` (which validates `http`/`https` via `normaliseFeedUrl`, applies the 15s timeout, parses RSS with `parseFeed`, and never throws).
- **Schema types (`amplify/data/resource.ts`)**:
  - `PreviewOutcome`: enum `'found' | 'invalidUrl' | 'unreachable' | 'notAFeed'`.
  - `PreviewEpisode`: customType with `guid: string`, `title: string`, `publishedAt: datetime?`, `durationSeconds: integer?`, `enclosureUrl: string`, `showNotes: string?`.
  - `PreviewPodcast`: customType with `title: string`, `author: string?`, `artworkUrl: string?`, `description: string?`, `episodes: PreviewEpisode[]`.
  - `PreviewPodcastResult`: customType with `outcome: PreviewOutcome`, `podcast: PreviewPodcast?`.
- **Episode ordering & limit**:
  - Sorts parsed episodes newest-first by `publishedAt` (undated episodes after dated ones, preserving feed order within ties) and returns at most **25** episodes.
  - Each episode keeps `showNotes` from `parseFeed` (defensively capped if absurdly large so the GraphQL response never exceeds AppSync limits).

### The client's boundary and session memory

- **`DataApi` (`src/services.ts`)**:
  - Adds `previewPodcast(feedUrl: string): Promise<PodcastPreviewResult>`.
  - Types:
    - `PreviewEpisode`: `{ id: string; podcastId: string; guid: string; title: string; publishedAt: string | null; durationSeconds: number | null; enclosureUrl: string; showNotes: string | null }`.
    - Synthetic IDs assigned client-side (or deterministically from `feedUrl` + `guid`): `podcastId = previewPodcastId(feedUrl)` (e.g. `preview:${feedUrl}`) and `id = previewEpisodeId(feedUrl, guid)` (e.g. `preview:${feedUrl}#${guid}`). A single helper `isPreviewPodcast(podcastId)` / `isPreviewEpisode(episode)` identifies preview items everywhere cleanly.
    - `PodcastPreview`: `{ title: string; author: string | null; artworkUrl: string | null; description: string | null; episodes: PreviewEpisode[] }`.
    - `PodcastPreviewResult`: `{ outcome: 'found'; podcast: PodcastPreview } | { outcome: 'invalidUrl' | 'unreachable' | 'notAFeed' }`.
  - Network/transport failures reject (just like `searchPodcasts`), letting the UI distinguish offline/unreachable errors and offer Retry.
- **`withSessionMemory` (`src/sessionMemory.ts`)**:
  - Wraps `previewPodcast` with `rememberLatest(20, ...)` caching only `{ outcome: 'found', ... }` results. Non-`found` outcomes (and rejections) are evicted immediately so Retry always fetches fresh.

### Preserving Search state and navigation

- **Lifted Search state**:
  - Search state (`term`, `genre`, `shown` listing/load state, and `subscribedByFeedUrl: Record<string, string>`) lives above `SearchScreen` (in `SignedInApp` or a dedicated hook held by `SignedInApp`), so navigating to a preview screen, a subscribed podcast screen, or an episode screen—and coming back—does not re-fetch or reset Search.
  - When a user subscribes to a show from Search or from a preview screen, `subscribedByFeedUrl` records `feedUrl → podcastId`. `SearchScreen` resolves whether a result is subscribed from `subscribedByFeedUrl[result.feedUrl] ?? result.podcastId`, verified against `inLibrary(podcastId)` (so unsubscribing later turns it back into `Subscribe`).
- **Search card interaction (`src/SearchScreen.tsx`)**:
  - Each result card is clickable across the card (using an accessible button for the show title/card body, with the `Subscribe` button as a sibling—never nested buttons—covering the card cleanly via CSS or layout).
  - Tapping an unsubscribed show calls `onOpenPreview(result)`.
  - Tapping a subscribed show calls `onOpenPodcast(podcastId, 'search')`.
  - Subscribed rows show `Subscribed` status text (no `Open` button).
- **Screen model (`src/SignedInApp.tsx`)**:
  - `MainScreen` gains `{ name: 'preview'; podcast: DirectoryPodcast }`.
  - `{ name: 'podcast'; podcastId: string; from?: 'library' | 'search' }` tracks where the podcast was opened from (defaulting to `'library'`).
  - `PodcastScreen` receives `backLabel` (`'Search'` when `from === 'search'`, `'Library'` otherwise) and `onBack` returns to `{ name: 'search' }` or `{ name: 'library' }`.
  - Subscribing on `PreviewScreen`: uses `useSubscribe(data)`. Once settled as `subscribed` or `alreadySubscribed` with `podcastId`, notifies `SignedInApp` to record `feedUrl → podcastId` and transition `screen` in place to `{ name: 'podcast', podcastId, from: 'search' }`.
  - `TabBar`: highlights `'search'` when `under.name === 'preview'` or `under.name === 'podcast' && under.from === 'search'`.
  - `PULL_TO_REFRESH`: excludes `'preview'` (just as it excludes `'search'`).

### The preview screen and show descriptions

- **Shared `ShowDescription` component**:
  - Extracts the safe HTML/plain-text sanitiser from `ShowNotes.tsx` (reusing the same `DOMParser` allowlist, entity decoding, plain-text paragraph handling, and `ExternalLink` with `noopener`/`noreferrer`—no timestamps needed in show descriptions).
  - Renders inside a clean collapsible container clamped to 3 lines when collapsed, with a `More` / `Less` toggle button (`aria-expanded`) when the text overflows (or isn't short).
  - Rendered on both `PreviewScreen` (once loaded) and `PodcastScreen` (when `podcast.description` is non-empty).
- **`PreviewScreen`**:
  - Top nav: `← Search` back button.
  - Header tray (rendered immediately from `DirectoryPodcast`): large `Artwork`, `<h1>` title, author, `Subscribe` button (showing `Subscribing…` while pending, inline error on subscribe failure), and once loaded, `ShowDescription`.
  - Below the header:
    - While loading: `<p role="status">Loading episodes…</p>`.
    - On offline / network error / `unreachable`: clear alert message + `Retry` button.
    - On `invalidUrl` / `notAFeed`: clear alert message ("The directory gave this show a feed that doesn’t work.") + `Retry` button.
    - On loaded with 0 episodes: `<p>No episodes yet.</p>`.
    - On loaded with episodes: `<ol className="episodes" aria-label="Episodes">` listing each `PreviewEpisode` with date, title (tappable to play/pause), Play/Pause circle button, `ShowNotesButton` ("i" icon opening preview episode show notes), duration, and offline notice when offline. No Add button, no MoreActions menu, no progress bar, no Queued/Downloaded badges, no episode search, no Recently Added tab.

### Ephemeral playback and preview episode screen

- **Preview episode representation**:
  - `PlayableEpisode` gains optional `preview?: true` (and `SignedInApp` holds an in-memory map/ref of recently loaded preview episodes' `showNotes` by episode ID so `NowPlayingScreen` can always supply show notes & show-notes chapters even after leaving the preview screen).
  - Checking `isPreviewEpisode(episode)` (via `episode.preview === true || isPreviewPodcast(episode.podcastId)`) works even if a `NativeLoaded` report comes back from Swift on iPhone (since Swift round-trips `id` and `podcastId`, where `podcastId` carries the `preview:` prefix!).
- **Zero persistence & zero Swift changes**:
  - `saveListeningState`: returns immediately without calling `listening.update` or `forgetKeptPlace` when `isPreviewPodcast(episode.podcastId)`.
  - `takenFromQueue`: returns immediately for preview episodes.
  - Because `listening.update` is never called for a preview episode, `listening.whenSaved(episodeId)` resolves immediately (`!local.has(episodeId)`), so `iphonePlayer.ts` automatically calls `changes.remove` for any `StoredChange` Swift wrote for the preview episode—leaving zero orphaned native records and zero DynamoDB writes, with no Swift changes.
  - `LAST_EPISODE_KEY`: `SignedInApp` does not write a preview episode to `DeviceStorage`, and `keepPlace` does not store a preview episode's place (and `takeKeptPlace` ignores any preview `podcastId`).
  - `useEpisodeStates`: passes `null` instead of `loaded.podcastId` when the loaded episode is a preview episode, avoiding unnecessary backend queries/subscriptions.
  - `EpisodeScreen` (for a preview episode):
    - `Screen` episode variant carries optional `previewShowNotes?: string | null` (or `preview?: true`).
    - When `preview` is true:
      - Renders `ShowNotes` directly from the in-memory `showNotes` (no `data.getShowNotes` call).
      - Skips `useEpisodeStates` (no backend wait before Play/seek are enabled).
      - Omits `DownloadControl` and `TranscriptView`.
      - Back label is the preview podcast's title (or `'Now Playing'` when opened from now playing).
      - Play and timestamp seeks start/seek ephemeral playback; disabled when offline (`Not available offline`).
  - `NowPlayingScreen`:
    - `useChapters` skips `data.getPublishedChapters` for preview episodes (never calls the backend) and computes `showNotes` chapters from the in-memory preview show notes instead of calling `data.getShowNotes`.
    - `embeddedChapters` from iPhone native audio continue to work automatically.
    - Tapping Info (`onOpenShowNotes`) opens the preview episode's `EpisodeScreen` with its in-memory `showNotes`.
    - Finishing a preview episode lets the player advance to the upcoming queue normally (existing behavior on both web and iPhone).
    - Subscribing to the podcast mid-play leaves the currently loaded preview episode playing undisturbed.

### Deploying

- The backend slices (storing `Podcast.description` + bumping `FEED_READER_VERSION`, and adding the `previewPodcast` query/Lambda) deploy on merge to `main` via Amplify as usual.
- Zero Swift changes are needed: the **iPhone app** picks up the feature with a normal web bundle release once the backend is deployed.

## Testing Decisions

Tests drive TinCan as the owner would (or handlers as AppSync would), asserting visible UI, returned data, and storage/sync boundaries rather than internal helper calls.

**Seams (all existing ones):**

- **Backend**: `parseFeed`, `refreshFeeds`, `ingestFeed`, and the new `previewPodcast` handler over faked HTTP and fake `FeedStore`, matching `amplify/directory/searchPodcasts.test.ts` and `amplify/feeds/searchEpisodes.test.ts`.
- **Web client**: full `SignedInApp` rendered over fake `DataApi` and fake `Player`, matching `src/Search.test.tsx`, `src/ShowNotes.test.tsx`, and `src/Playback.test.tsx`. Fake `DataApi` gains `previewPodcast` responses, failure triggers, and call counts.
- **iPhone JavaScript**: full `SignedInApp` over fake `NativeBridge` (matching `src/IphonePlayback.test.tsx` and `src/IphoneListening.test.tsx`).

**Key behaviors to verify:**

- **Feed parsing & backfill**: `parseFeed` extracts `channel.description`, falls back to `itunes:summary`, returns `null` when blank; `ingestFeed` stores it; `refreshFeeds` performs one full read for podcasts behind `FEED_READER_VERSION = 2` and backfills `description`, then resumes conditional GETs.
- **`previewPodcast` handler**: returns newest 25 episodes sorted newest-first with show notes and show description; rejects non-http(s) URLs (`invalidUrl`); maps HTTP/network errors (`unreachable`) and invalid XML (`notAFeed`); redacts URLs from unexpected errors; writes nothing to `FeedStore`.
- **Search & navigation**: tapping an unsubscribed card opens preview; tapping `Subscribe` on the card still subscribes directly without opening preview; tapping a subscribed card opens `PodcastScreen` (no `Open` button); Back from either returns to Search with term, genre, and results preserved; subscribing from preview swaps into `PodcastScreen` in place, Back returns to Search, and the row now shows `Subscribed`.
- **Preview screen & descriptions**: directory header shows immediately while feed loads; description renders sanitised (scripts/unsafe links stripped, valid external links open safely with `noopener`/`noreferrer`), clamps with `More`/`Less`; error + Retry works and Retry actually re-fetches; revisiting a cached preview makes no second `previewPodcast` call; subscribed `PodcastScreen` renders its clamped description too.
- **Ephemeral playback (web & iPhone)**: playing a preview episode updates MiniPlayer & Now Playing; show notes & timestamp seek work without `getShowNotes`; show-notes chapters work without `getPublishedChapters`; `saveEpisodeState` is never called; `LAST_EPISODE_KEY` is never written with a preview episode; no Queue/Download/Add/Mark-played buttons appear; offline disables Play/seek; subscribing mid-play does not stop playback; on iPhone fake native bridge, native `StoredChange` records emitted for a preview episode are cleared via `changes.remove` without ever calling `saveEpisodeState`.
- **Nothing breaks**: existing Search, ShowNotes, Playback, Listening, FeedRefresh, Chapters, Offline, and iPhone test suites continue to pass.

## Out of Scope

- **Episode search or Recently Added tab on the preview screen**: preview shows only the newest 25 episodes.
- **Queueing, downloading, or saving listening progress on unsubscribed episodes**: those require subscribing.
- **Published chapters and transcripts on preview episodes**: skipped to avoid unstored-episode backend fetches; show-notes chapters and iPhone embedded chapters still work.
- **Migrating an actively playing preview episode into a tracked library episode upon subscribing**: playback stays uninterrupted and ephemeral for that play.
- **Extra feed metadata beyond description and episodes** (website link, copyright, explicit badge, genre tags, total episode count).
- **Previewing a pasted/private RSS URL before subscribing**: previews apply to public directory shows in Search.
- **Native Swift changes**: none needed.

## Order of work

Suggested vertical slices when breaking this spec into tickets under `.scratch/tincan-podcast-preview/issues/`:

1. **01 — Store and backfill podcast descriptions (backend + client display)**: `parseFeed` extracts `description`, `Podcast` stores it, `FEED_READER_VERSION` bumps to 2, shared sanitised `ShowDescription` component displays it clamped with `More`/`Less` on `PodcastScreen`. Blocked by nothing.
2. **02 — `previewPodcast` backend query and client boundary**: new `preview-podcast` Lambda + AppSync query returning description and newest 25 episodes with show notes, wired into `DataApi`, `amplifyServices`, `withSessionMemory`, and fakes. Blocked by 01 (reuses `ParsedPodcast.description`).
3. **03 — Search card navigation, preserved Search state, and `PreviewScreen`**: lift Search state, make Search cards tappable (drop `Open` button), Back returns to Search with state preserved, build `PreviewScreen` (immediate header, loading/error/retry, clamped description, newest 25 episodes, read-only episode show notes, Subscribe transitions in place to `PodcastScreen`). Blocked by 01 and 02.
4. **04 — Ephemeral playback of preview episodes (web and iPhone)**: play/pause/seek preview episodes in MiniPlayer and Now Playing with show-notes chapters and embedded chapters, preview show notes from Now Playing, zero persistence/sync/native-change leaks, uninterrupted subscribe mid-play, and full web + iPhone tests. Blocked by 03.
