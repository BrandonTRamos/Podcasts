// A refresh observer only needs identifiers, favorite state and publication
// times. Do not pass feed or enclosure addresses into the dispatch layer.
export type RefreshedPodcast = { id: string, listenerId: string, favoriteOrder?: number | null }
export type RefreshedRelease = { id: string, podcastId: string, publishedAt: string }
export type AfterRefresh = (podcasts: RefreshedPodcast[], releases: RefreshedRelease[], hourly: boolean) => Promise<void>

/** An error whose name says what went wrong wherever only names are logged. */
export const named = (name: string, message: string) => Object.assign(new Error(message), { name })

/** What kind of error it was, safe to log: a message can hold an address or a title. */
export const errorName = (error: unknown) =>
  error instanceof Error && /^[A-Za-z]{1,64}$/.test(error.name) ? error.name : 'Error'
