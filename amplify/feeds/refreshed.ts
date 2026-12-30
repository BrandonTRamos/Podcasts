// A refresh observer only needs identifiers, favorite state and publication
// times. Do not pass feed or enclosure addresses into the dispatch layer.
export type RefreshedPodcast = { id: string, listenerId: string, favoriteOrder?: number | null }
export type RefreshedRelease = { id: string, podcastId: string, publishedAt: string }
export type AfterRefresh = (podcasts: RefreshedPodcast[], releases: RefreshedRelease[], hourly: boolean) => Promise<void>
