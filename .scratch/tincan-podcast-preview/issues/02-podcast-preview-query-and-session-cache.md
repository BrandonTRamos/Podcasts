# 02: Podcast preview query and session cache

**What to build:** Add the authenticated `previewPodcast` backend query and Lambda that fetches a public RSS feed and returns its show metadata, description, and newest 25 episodes (with show notes) without storing anything in DynamoDB. Wire it into the client's `DataApi`, `amplifyServices`, session-memory cache (`withSessionMemory`), and test fakes. Backend and client boundary only: no UI changes yet. (Spec: "Fetching a podcast preview", "The client's boundary and session memory"; stories 8, 22, 23.)

**Blocked by:** 01

**Status:** ready-for-agent

**Read first:** `.scratch/tincan-podcast-preview/spec.md` (Implementation Decisions); `amplify/directory/searchPodcasts.ts`, `amplify/feeds/searchEpisodes.ts`, `amplify/feeds/fetchFeed.ts`, and `amplify/feeds/feedUrlSecrecy.test.ts`; `amplify/data/resource.ts` and `amplify/backend.ts`; `src/sessionMemory.ts` and `src/amplifyServices.ts`.

- [ ] New Lambda `amplify/functions/preview-podcast/` (`resource.ts`, `handler.ts`) and pure handler module, registered in `amplify/backend.ts` and wired to a `previewPodcast(feedUrl: String!)` query in `amplify/data/resource.ts` authorized for `allow.authenticated()` only
- [ ] The new function is covered by alerts (`backendFunctions`) and the Node version rule (`raiseNodeVersion`) automatically without extra table grants (it stores nothing in DynamoDB)
- [ ] The handler validates `feedUrl` via `fetchFeed` (`http`/`https` only), wraps execution in `withUrlsRedactedFromErrors`, and returns `{ outcome: 'found', podcast }` or `{ outcome: 'invalidUrl' | 'unreachable' | 'notAFeed', podcast: null }`
- [ ] Returned `podcast` includes `title`, `author`, `artworkUrl`, `description`, and up to the **25 newest episodes** (sorted newest-first by `publishedAt`, undated episodes after dated ones preserving feed order), each carrying `guid`, `title`, `publishedAt`, `durationSeconds`, `enclosureUrl`, and `showNotes`
- [ ] Oversized episode `showNotes` or combined payload is defensively capped so a pathological feed cannot exceed AppSync's response size limit
- [ ] `src/services.ts` defines `PreviewEpisode`, `PodcastPreview`, `PodcastPreviewResult`, `DataApi.previewPodcast(feedUrl)`, and deterministic synthetic preview ID helpers (`previewPodcastId`, `previewEpisodeId`, `isPreviewPodcast`, `isPreviewEpisode`)
- [ ] `src/amplifyServices.ts` implements `previewPodcast`, mapping backend episodes to `PreviewEpisode` with synthetic preview IDs and throwing on transport/GraphQL failure
- [ ] `withSessionMemory` caches the last 20 `found` previews keyed by `feedUrl` in memory only (never in `DeviceStorage`), forgets them on sign-out, and never caches non-`found` outcomes or rejections so retrying fetches fresh
- [ ] Fake `DataApi` in `src/test/fakes.ts` supports configuring preview responses, failure outcomes/rejections, and counting calls per `feedUrl`
- [ ] Backend tests cover valid feed (newest 25 sorting, show notes, description), non-http(s) URL (`invalidUrl`), HTTP/network error (`unreachable`), invalid XML (`notAFeed`), payload cap, URL redaction in errors/logs, and zero store writes
- [ ] Client tests verify `withSessionMemory` caching (hit reuses answer, failure/non-`found` retries, LRU cap at 20, nothing written to `DeviceStorage`)
- [ ] `npm run check` is green
- [ ] The pull request notes that merging deploys the new `previewPodcast` query and Lambda
