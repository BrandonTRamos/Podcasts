# Feeds

**Treat feed, chapter and transcript URLs as secrets.** Handlers never log them. Redact URLs before logging or rethrowing unexpected errors.

## Subscribe and ingest

[Subscribe](../amplify/feeds/subscribe.ts) accepts HTTP(S) feeds, reports existing subscriptions and otherwise returns a pending `SubscribeRequest` immediately. DynamoDB TTL is one day. The [library](../src/LibraryScreen.tsx) shows “Checking the feed…” and observes the result, then opens the podcast or reports the error.

[Ingest](../amplify/feeds/ingestFeed.ts) runs from the [request stream](../amplify/backend.ts), up to four requests at once. Bad feeds yield `unreachable`, `notAFeed` or `failed` without adding a podcast. For a good feed it adds the podcast, marks the request `subscribed`, then stores the [newest 100 episodes](../amplify/functions/ingest-feed/resource.ts) (`FIRST_INGEST_EPISODE_LIMIT`). IDs use the podcast and item GUID, falling back to the enclosure URL. Retries cannot duplicate episodes. Write the feed version last so a failed ingest can resume.

## Chapters and transcripts

[The parser](../amplify/feeds/parseFeed.ts) takes `podcast:chapters` and chooses one `podcast:transcript`, preferring JSON, WebVTT, SRT, then text. First wins within a kind. Use the declared type, falling back to the URL extension. Ignore HTML, unknown kinds and non-absolute or non-HTTP(S) addresses.

The backend fetches by episode ID because most hosts block browser requests. The client never requests the file URLs. The [shared fetch](../amplify/episodeFiles/fetchFile.ts) allows HTTP(S), times out after 10 seconds, enforces the caller’s size limit and returns neither exceptions nor addresses. No episode or file means `none` without a fetch. Network failures, bad HTTP status, timeout or excess size mean `unavailable`. The backend fetches afresh. [Session memory](../src/sessionMemory.ts) caches successful results and absence until sign-out.

### Published chapters

[The query](../amplify/episodeFiles/publishedChapters.ts) accepts up to 1 MiB. [Parsing](../amplify/episodeFiles/readPublishedChapters.ts) needs two usable chapters for `found`, otherwise `none`. The client remembers the last 50 episodes queried. [Playback](../src/chapterSources.ts) takes the first source with two chapters inside the recording, in order of published, embedded and show notes.

### Transcripts

[The query](../amplify/episodeFiles/transcript.ts) allows 10 MiB and caps serialized cues at 1 MiB to stay below AppSync’s 5 MB limit. The client knows the kind, asks on opening Transcript and remembers the last three episodes queried. See [search](search.md#transcript-search).

[Read the content](../amplify/episodeFiles/readTranscript.ts) regardless of declared kind. Detect WebVTT headers, Podcasting 2.0 JSON `segments` and SRT timing. A web or XML error page produces no cues (`none`). For plain text each paragraph is a cue. Otherwise join consecutive passages from one speaker until a speaker change, the first sentence end after 200 characters or before exceeding 500. Return `found` for usable cues.

## Refresh

[Refresh](../amplify/feeds/refreshFeeds.ts) runs hourly across libraries via EventBridge Scheduler. The asynchronous `refreshPodcast` mutation verifies the caller’s Cognito sub before refreshing a single subscription. [Podcast controls](../src/PodcastScreen.tsx) show the last refresh, failures and a manual refresh button.

- Use conditional GET with `If-None-Match` and `If-Modified-Since` from `etag` and `lastModified`. An unchanged feed needs no writes. For changed feeds [store](../amplify/feeds/storeEpisodes.ts) the newest `EPISODE_LIMIT` items (100), updating changed fields including audio URLs under the same ID. Then write podcast details, version and `lastFetchedAt`.
- Raise `FEED_READER_VERSION` in [parseFeed](../amplify/feeds/parseFeed.ts) when extraction changes. A stale `feedReaderVersion` forces one full fetch, including updates to already stored [older episodes](search.md#older-episodes) still listed. Write the version last.
- Record `lastFetchError` once per failure state and continue. Unexpected failures record `failed` and fail the run after the other feeds finish.

After feed storage, the [favorites dispatcher](../amplify/favoriteJobs/refresh.ts) considers the configured Listener’s public favorites. It combines newly stored releases with an overlapping read of the date index, including on unchanged hourly refreshes. The [worker](../scripts/adSkipping/cloud/README.md) rechecks authorization before downloading, analyzing and publishing. These operations never write listening history.

[Feed storage](../amplify/feeds/storeEpisodes.ts) reads groups of five episode IDs through aliases of the existing AppSync primary-key query. The IDs are variables. Every result must be present under its correct alias, including an explicit null for a missing episode. A failed or incomplete read cannot authorize an insert. Writes still go through the ordinary mutations, and the feed version is written last.

[Sequential playback](../amplify/feeds/archive.ts) targets 1 MiB of escaped UTF-8 JSON per response, leaving room for the continuation token. A single unusually large item travels alone. Each continuation still verifies the complete order and subscription, since a publisher change could otherwise skip an episode.

## Latest episodes

Trusted writes set both `Episode.listenerId` and `Episode.listing` to the podcast’s listener. AppSync authorizes reads and subscriptions by `listenerId`. The iPhone pages through its `listEpisodesByDate` listing partition by descending `publishedAt`, up to 50 across subscriptions. Undated items stay out. [Migration](library-migration.md) must populate both fields even on older saved episodes. Reads never backfill them. [Latest](../src/LatestScreen.tsx) groups by [local calendar day](../src/latestDays.ts).

## Unsubscribe

[Reject blank or missing IDs](../amplify/feeds/unsubscribe.ts) before listing anything. Otherwise the data API would drop the filter and match every record. Remove that listener’s states (including queue places) and episodes concurrently. Wait for both before deleting the podcast so a retry can finish. A missing or foreign podcast counts as success without disclosing another listener’s subscription. Sweep again for concurrent writes. Log final sweep failures without reporting failure after deletion.

The client confirms, stops playback from that podcast to prevent further saves, then forgets local listening state on success and returns to the library.

## OPML import

[Parse](../src/opml.ts) well-formed XML rooted at `<opml>`. Refuse files over 5 MiB before reading. “Import OPML file” takes distinct `xmlUrl` feeds from outlines at any depth. [Import](../src/opmlImport.ts) uses four concurrent subscriptions, continues across screens and counts a missing result as failed after ten minutes. Podcasts appear as added. Report added, already subscribed and failed counts, naming failed feeds.
