import { useEffect, useMemo, useReducer, useState } from 'react'
import type { EpisodeActions } from './EpisodeRow'
import { newEpisodeCandidates, newEpisodeIdsFromCandidates } from './episodes'
import { useEpisodeStatesOfEach } from './listening'
import { usePreparedReleases } from './preparedEpisodes'
import type { DataApi, Episode } from './services'

/** Redraw only when the clock crosses a three-day cutoff, even if the time was set back. */
export function useNewEpisodeIds(episodes: Episode[], { listening, player }: EpisodeActions) {
  const candidates = useMemo(() => newEpisodeCandidates(episodes), [episodes])
  const { ids, lastExpiry, nextExpiry } = newEpisodeIdsFromCandidates(candidates, listening.get)
  const [, refresh] = useReducer((version: number) => version + 1, 0)
  useEffect(() => {
    if (lastExpiry === -Infinity && nextExpiry === Infinity) return
    return player.subscribe(() => {
      if (document.visibilityState === 'hidden') return
      const now = Date.now()
      if (now < lastExpiry || now >= nextExpiry) refresh()
    })
  }, [player, lastExpiry, nextExpiry])
  return ids
}

/**
 * How many new episodes each podcast has, by podcast ID, kept current as
 * refreshes find episodes and the listener plays them: one at most, unless
 * its latest came out together (see `newEpisodeIds`). A podcast with none,
 * or whose listening state has not arrived, is left out, so a count never
 * shows only to vanish. Counted from the latest episodes across the library,
 * which hold the most recent of any podcast they hold an episode of, and
 * reach back further than three days unless the library is very busy.
 */
export function useNewEpisodeCounts(
  data: Pick<DataApi, 'observeLatestEpisodes'>,
  actions: EpisodeActions,
): ReadonlyMap<string, number> {
  const { listening } = actions
  const [latest, setEpisodes] = useState<Episode[] | null>(null)
  // On failure the counts stay as they were: they are a hint, not the list itself.
  useEffect(() => data.observeLatestEpisodes({ next: setEpisodes, error: () => {} }), [data])
  usePreparedReleases(latest, actions.prepared)
  const episodes = latest ?? []
  useEpisodeStatesOfEach(listening, episodes)

  const fresh = useNewEpisodeIds(episodes, actions)
  const counts = new Map<string, number>()
  for (const episode of episodes) {
    if (listening.status(episode.podcastId) !== 'loaded' || !fresh.has(episode.id)) continue
    counts.set(episode.podcastId, (counts.get(episode.podcastId) ?? 0) + 1)
  }
  return counts
}
