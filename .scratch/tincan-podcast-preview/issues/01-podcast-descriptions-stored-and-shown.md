# 01: Podcast descriptions are stored and shown

**What to build:** Read each podcast's show description from its RSS feed, store it on the `Podcast` record, backfill existing subscriptions automatically on refresh via `FEED_READER_VERSION`, and display the sanitised description (clamped to a few lines with a `More` / `Less` toggle) on `PodcastScreen`. (Spec: "Show descriptions in feeds and storage", "The preview screen and show descriptions"; stories 19, 20, 21.)

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

**Read first:** `.scratch/tincan-podcast-preview/spec.md` (Implementation Decisions); `amplify/feeds/parseFeed.ts`, `amplify/feeds/refreshFeeds.ts`, `amplify/feeds/ingestFeed.ts`, and `amplify/feeds/feedStore.ts`; `src/ShowNotes.tsx` and `src/PodcastScreen.tsx`.

- [ ] `parseFeed` extracts `description` on `ParsedPodcast` from `channel.description`, falling back to `channel['itunes:summary']` (trimmed; `null` when absent or blank)
- [ ] `FEED_READER_VERSION` is bumped from `1` to `2`, so existing podcasts behind version `2` are fetched in full once on refresh, gain their `description`, and then resume conditional GETs
- [ ] The `Podcast` model in `amplify/data/resource.ts`, `PodcastRecord`, `amplifyFeedStore.ts`, `amplify/test/fakes.ts`, `src/services.ts` (`Podcast`), `src/amplifyServices.ts` (`podcastFields`), and `src/test/fakes.ts` all carry optional `description` (`string | null`, defaulting to `null` on records stored before this change)
- [ ] A shared `ShowDescription` component sanitises untrusted HTML or plain text using the same allowlist and safe external-link handling as `ShowNotes` (no scripts, unsafe markup, or unsafe link schemes; links open with no opener and no referrer; no timestamp seek buttons)
- [ ] `ShowDescription` clamps long descriptions to ~3 lines with a `More` / `Less` toggle button (`aria-expanded`) when truncated, and renders nothing when `description` is `null` or sanitises to empty text
- [ ] `PodcastScreen` displays `ShowDescription` below the podcast header tray when the podcast has a description
- [ ] Backend tests cover `parseFeed` (`channel.description`, `itunes:summary` fallback, blank/missing), `ingestFeed` storing `description`, and `refreshFeeds` backfilling existing podcasts behind `FEED_READER_VERSION = 2`
- [ ] Client tests cover `PodcastScreen` displaying a sanitised description, hostile HTML/script/unsafe-link stripping, `More` / `Less` toggle behavior, and omitting the description block when absent
- [ ] Existing feed, refresh, show-notes, and podcast screen tests pass with no unintended changes
- [ ] `npm run check` is green
- [ ] The pull request notes that merging deploys the backend schema/function update and the next hourly refresh reads each feed in full once to backfill descriptions
