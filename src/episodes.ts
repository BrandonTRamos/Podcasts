import { newestFirst, timestamp } from '../amplify/data/latestEpisodes'
import { formatDuration, hasLength } from './format'
import type { Episode, EpisodeState } from './services'

/** How long after it is published a podcast's most recent episode, not yet started, still counts as new. */
export const NEW_FOR_MS = 3 * 24 * 60 * 60 * 1000

export interface NewEpisodeCandidate {
  id: string
  expires: number
}

/** Each podcast's most recent episode(s) with their three-day expiry timestamp. */
export function newEpisodeCandidates(episodes: Episode[]): NewEpisodeCandidate[] {
  const mostRecent = new Map<string, number>()
  const times = episodes.map(({ podcastId, publishedAt }) => {
    const time = timestamp(publishedAt)
    mostRecent.set(podcastId, Math.max(time, mostRecent.get(podcastId) ?? -Infinity))
    return time
  })
  const candidates: NewEpisodeCandidate[] = []
  episodes.forEach(({ id, podcastId }, i) => {
    if (times[i] === mostRecent.get(podcastId)) {
      candidates.push({ id, expires: times[i] + NEW_FOR_MS })
    }
  })
  return candidates
}

/** Evaluates precomputed candidates against listening state and the current clock. */
export function newEpisodeIdsFromCandidates(
  candidates: readonly NewEpisodeCandidate[],
  stateOf: (episodeId: string) => EpisodeState | undefined,
  now = Date.now(),
) {
  const ids = new Set<string>()
  let lastExpiry = -Infinity
  let nextExpiry = Infinity
  for (const { id, expires } of candidates) {
    if (expires <= now) {
      lastExpiry = Math.max(lastExpiry, expires)
      continue
    }
    const state = stateOf(id)
    if (state?.played || (state && state.positionSeconds > 0)) continue
    ids.add(id)
    nextExpiry = Math.min(nextExpiry, expires)
  }
  return { ids, lastExpiry, nextExpiry }
}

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
  return newEpisodeIdsFromCandidates(newEpisodeCandidates(episodes), stateOf, now)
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

/**
 * How much there is to hear of an episode, in words: its length, or what is
 * left once started. With no known length, how far in it is, or null if it
 * isn't started. And the share heard, from 0 to 1, which is 0 unless both its
 * place and its length are known.
 */
export function heardOf(episode: Episode, state: EpisodeState | undefined): { amount: string | null; share: number } {
  const duration = hasLength(episode) ? episode.durationSeconds : null
  const position = state && isInProgress(state) ? Math.min(state.positionSeconds, duration ?? Infinity) : null
  if (duration === null) return { amount: position === null ? null : `${formatDuration(position)} in`, share: 0 }
  if (position === null) return { amount: formatDuration(duration), share: 0 }
  return { amount: `${formatDuration(duration - position)} left`, share: position / duration }
}
