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
