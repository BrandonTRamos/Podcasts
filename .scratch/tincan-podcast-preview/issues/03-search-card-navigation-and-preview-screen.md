# 03: Search card navigation and preview screen

**What to build:** Make every podcast card in Search tappable—unsubscribed cards open a new `PreviewScreen`, already-subscribed cards open `PodcastScreen` (dropping the separate `Open` button)—preserve Search state across navigation, transition seamlessly into `PodcastScreen` when subscribing from a preview, and let the owner browse a preview's description, newest 25 episodes, and read-only episode show notes. (Spec: "Preserving Search state and navigation", "The preview screen and show descriptions"; stories 1–11, 21, 23.)

**Blocked by:** 01, 02

**Status:** ready-for-agent

**Read first:** `.scratch/tincan-podcast-preview/spec.md` (Implementation Decisions); `src/SearchScreen.tsx`, `src/PodcastScreen.tsx`, `src/EpisodeScreen.tsx`, `src/SignedInApp.tsx`, `src/Search.test.tsx`, and `CONTEXT.md`.

- [ ] Search state (`term`, `genre`, active listing/results, and `subscribedByFeedUrl`) is lifted so navigating from Search to a preview, a subscribed podcast, or an episode—and pressing Back—preserves the query/genre and results without re-fetching
- [ ] Tapping anywhere on an unsubscribed Search result card (outside its `Subscribe` button) opens `PreviewScreen`; tapping `Subscribe` still subscribes directly without opening preview; no nested `<button>` elements
- [ ] Tapping anywhere on an already-subscribed Search result card opens its `PodcastScreen`; the separate `Open` button is removed and replaced by the `Subscribed` label
- [ ] `PodcastScreen` opened from Search displays `← Search` as its back button, returns to Search when pressed, and keeps the `Search` tab highlighted in `TabBar`
- [ ] `PreviewScreen` renders artwork, title, author, and `Subscribe` button immediately from the Search directory result while `data.previewPodcast(result.feedUrl)` loads
- [ ] Once loaded, `PreviewScreen` shows the clamped sanitised `ShowDescription` (when present) and the newest 25 episodes (`date`, `title`, `duration`, and info button to open read-only show notes), with no Add button, MoreActions menu, episode search, or Recently Added tab
- [ ] Loading, empty (`No episodes yet.`), offline, `unreachable`, `invalidUrl`, and `notAFeed` states show clear status/alert messages, with a `Retry` button on failures that re-fetches
- [ ] Tapping an episode's info button on `PreviewScreen` opens `EpisodeScreen` using the preview episode's in-memory `showNotes` directly (no `data.getShowNotes` call, no `useEpisodeStates` wait, no Download control, no Transcript pill), with Back returning to `PreviewScreen`
- [ ] Tapping `Subscribe` on `PreviewScreen` subscribes via `useSubscribe(data)`; on `subscribed` or `alreadySubscribed`, `subscribedByFeedUrl` records `feedUrl → podcastId` and the screen transitions in place to `PodcastScreen` (whose Back button still returns to Search, where the card now shows `Subscribed`)
- [ ] `PullToRefresh` is disabled on `PreviewScreen`; `VIEW_KEY` falls back to `{ name: 'search' }` if the app is hidden while on `PreviewScreen` or a preview episode's screen (never writing preview data to `DeviceStorage`)
- [ ] `CONTEXT.md` gains **Podcast preview** and **Preview episode** under Language, matching the spec
- [ ] Tests drive the full app over fake `DataApi` covering Search card taps, preserved Search state on Back, newly-subscribed state reflected on Back, immediate directory header + feed loading, cached revisit (single `previewPodcast` call), failure + Retry, clamped description, read-only preview episode show notes, and in-place transition on subscribe from preview
- [ ] Existing Search tests are updated only where the `Open` button removal applies; all other suites pass unchanged
- [ ] `npm run check` is green
