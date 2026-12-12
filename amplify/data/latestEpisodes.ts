/**
 * Every episode's `listing` field holds this one value, so that a single index
 * query (`listEpisodesByDate`, sorted on `publishedAt`) gives the latest
 * episodes across all podcasts. Shared by the backend, which writes it, and the
 * client, which queries it; kept apart from `resource.ts` so the client bundle
 * need not import the backend's definitions.
 */
export const LATEST_LISTING = 'latest'

export const timestamp = (iso: string | null | undefined) => iso ? Date.parse(iso) : -Infinity

/** Parse each date once. Ties and undated entries retain feed order. */
export function newestFirst<T extends { publishedAt: string | null }>(
  episodes: T[],
  time = (episode: T) => timestamp(episode.publishedAt),
): T[] {
  return episodes
    .map((episode) => ({ episode, at: time(episode) }))
    .sort((a, b) => b.at - a.at || 0)
    .map(({ episode }) => episode)
}
