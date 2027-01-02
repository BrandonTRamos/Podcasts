# Search

## Directory

[Podcast search](../amplify/directory/searchPodcasts.ts) asks the iTunes Search API for up to 25 results in directory order. Return title, author, artwork and HTTP(S) feed URL, plus the ID for an existing subscription. Omit results without a usable feed. An unreachable directory or unusable answer returns `directoryUnavailable`.

[Top shows](../amplify/directory/topPodcasts.ts) reads up to 50 shows by popularity in Apple’s US chart (`CHART_COUNTRY`), overall or by [genre](../amplify/directory/genres.ts) (`DirectoryGenre`). The chart lacks feeds, so one batch lookup follows it. Warm functions cache charts for one hour, checking library membership on every request. Neither API needs a key. A failure of Apple’s undocumented `/us/rss/toppodcasts/…/json` endpoint leaves ordinary search available.

## Search screen

[Search](../src/SearchScreen.tsx) opens on the overall chart with genre choices. Results replace the chart until clearing the search restores the last chart. “Subscribed” results open the podcast. Others open a [preview](../src/PreviewScreen.tsx) or let the listener subscribe through the [same mutation](feeds.md#subscribe-and-ingest) as a pasted URL, without showing the feed URL.

## Episode search

[Episode controls](../src/EpisodeTools.tsx) replace All and Unplayed with “Search episodes”. Closing clears the query. [The podcast screen](../src/PodcastScreen.tsx) immediately filters stored titles, including previously kept episodes, even offline. Each visit to a podcast keeps its search, tab and Unplayed filter while it stays in the [history of screens](../src/screenHistory.ts). [Word matching](../amplify/feeds/matchWords.ts) requires every search word at a word start in any order, ignoring case, accents and apostrophes.

## Transcript search

[Transcript](../src/Transcript.tsx) uses the same rule via `wordFinder` on each cue including its speaker. “Search the transcript” shows the count, filters cues and marks matches offline once loaded. The words survive section changes until the episode screen closes.

## Older episodes

[Search older episodes](../src/OlderEpisodes.tsx) or the keyboard search key triggers a [fresh feed search](../amplify/feeds/searchEpisodes.ts) across titles and show notes without markup. Return the newest 50 matches without notes and whether there were more. Search stores nothing, cannot find items trimmed by the publisher and returns `feedUnavailable` for fetch failures.

[Add](../amplify/feeds/keepEpisode.ts) fetches again and keeps one match, including notes, using the ingest ID. It sorts by date and supports playback, resume, queueing and download until unsubscribe. Ordinary [refreshes](feeds.md#refresh) retain older episodes but only update the newest 100. Reader-version backfills also update older stored episodes still in the feed.
