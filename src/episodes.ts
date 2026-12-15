import { newestFirst, timestamp } from '../amplify/data/latestEpisodes'
import type { Episode, EpisodeState } from './services'

/** Only the saved releases of this show, independent of the screen and listening history. */
export function followingEpisodes(start: Episode, saved: Episode[]): Episode[] {
  const show = saved.filter(({ podcastId }) => podcastId === start.podcastId)
  const episodes = new Map(show.map((episode) => [episode.id, episode]))
  episodes.set(start.id, start)
  const ordered = [...episodes.values()].sort((a, b) =>
    timestamp(a.publishedAt) - timestamp(b.publishedAt) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  )
  return ordered.slice(ordered.indexOf(start) + 1)
}

/** How long after it is published a podcast's most recent episode, not yet started, still counts as new. */
export const NEW_FOR_MS = 3 * 24 * 60 * 60 * 1000

/**
 * Which of the episodes to call new, by ID: a podcast's most recent one, if
 * it was published within the last three days and is not started or played.
 * So at most one episode per podcast is new (more only when its latest share
 * a publish time), an earlier one never is however recent, and neither is an
 * undated one. Each podcast's most recent is judged among the episodes given,
 * which must therefore include it.
 */
export function newEpisodeIds(
  episodes: Episode[],
  stateOf: (episodeId: string) => EpisodeState | undefined,
  now = Date.now(),
) {
  const mostRecent = new Map<string, number>()
  const times = episodes.map(({ podcastId, publishedAt }) => {
    const time = timestamp(publishedAt)
    mostRecent.set(podcastId, Math.max(time, mostRecent.get(podcastId) ?? -Infinity))
    return time
  })
  const ids = new Set<string>()
  let lastExpiry = -Infinity
  let nextExpiry = Infinity
  episodes.forEach(({ id, podcastId }, i) => {
    if (times[i] !== mostRecent.get(podcastId)) return
    const expires = times[i] + NEW_FOR_MS
    if (expires <= now) {
      lastExpiry = Math.max(lastExpiry, expires)
      return
    }
    const state = stateOf(id)
    if (state?.played || (state && state.positionSeconds > 0)) return
    ids.add(id)
    nextExpiry = Math.min(nextExpiry, expires)
  })
  return { ids, lastExpiry, nextExpiry }
}

/**
 * A podcast's Recently Added, of its episodes (all the library has, so its
 * most recent is among them): those the listener added, those this device
 * has downloaded or begun to, and the new one. Ordered by
 * when each was added or, if later or never added, published, latest first.
 */
export function recentlyAdded(
  episodes: Episode[],
  stateOf: (episodeId: string) => EpisodeState | undefined,
  downloaded: (episodeId: string) => boolean,
  fresh: ReadonlySet<string>,
): Episode[] {
  return newestFirst(
    episodes.filter(({ id }) => stateOf(id)?.addedAt != null || downloaded(id) || fresh.has(id)),
    (episode) => Math.max(timestamp(stateOf(episode.id)?.addedAt), timestamp(episode.publishedAt)),
  )
}

/** Whether the listener has started the episode but not finished it: a place past the start, and not played. */
export function isInProgress(state: Pick<EpisodeState, 'positionSeconds' | 'played'> | undefined): boolean {
  return state !== undefined && !state.played && state.positionSeconds > 0
}
