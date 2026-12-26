import { type EpisodeActions, EpisodeRow } from './EpisodeRow'
import { Loading } from './Loading'
import { useNewEpisodeIds } from './newEpisodes'
import { StarIcon } from './Icons'
import { useEpisodeList } from './lists'
import { usePreparedReleases } from './preparedEpisodes'
import { DirectionalView } from './MotionViews'
import type { DataApi } from './services'

const LATEST_FILTER_ORDER = ['all', 'unplayed', 'favorites', 'short'] as const
export type LatestFilter = (typeof LATEST_FILTER_ORDER)[number]

const emptyMessages: Record<Exclude<LatestFilter, 'all'>, string> = {
  unplayed: 'No unplayed episodes.',
  favorites: 'No episodes from your favorites.',
  short: 'No episodes under 30 minutes.',
}

/**
 * The newest episodes across every subscription, newest first, kept current as
 * refreshes find new ones. Quick filters over the list narrow it to those
 * unplayed, from a favorite, or short.
 */
export function LatestScreen({
  data,
  actions,
  filter,
  onSelectFilter,
}: {
  data: Pick<DataApi, 'observeLatestEpisodes'>
  actions: EpisodeActions
  /** Kept by the app, so it outlasts a visit to another screen. */
  filter: LatestFilter
  onSelectFilter: (filter: LatestFilter) => void
}) {
  const { listening, podcastOf } = actions
  const { list: episodes, statesStatus, ready } = useEpisodeList(data, data.observeLatestEpisodes, actions)
  usePreparedReleases(episodes.status === 'loaded' ? episodes.items : null, actions.prepared)
  const fresh = useNewEpisodeIds(episodes.status === 'loaded' ? episodes.items : [], actions)

  let content
  if (episodes.status === 'failed') content = <p role="alert">Couldn’t load the latest episodes.</p>
  else if (episodes.status === 'loading' || !ready) content = <Loading>Loading episodes…</Loading>
  else if (episodes.items.length === 0) content = <p>No episodes yet.</p>
  else {
    const shown = episodes.items.filter(({ id, podcastId, durationSeconds }) => {
      if (filter === 'unplayed') return !listening.get(id)?.played
      if (filter === 'favorites') return podcastOf(podcastId)?.favoriteOrder != null
      if (filter === 'short') return durationSeconds !== null && durationSeconds < 30 * 60
      return true
    })
    const labels = {
      all: `All (${episodes.items.length})`,
      unplayed: 'Unplayed',
      favorites: (
        <>
          <StarIcon filled size={12} />
          Favorites
        </>
      ),
      short: '< 30 min',
    }
    content = (
      <>
        <div className="quick-filters" role="group" aria-label="Quick filters">
          {LATEST_FILTER_ORDER.map((key) => (
            <button key={key} type="button" aria-pressed={filter === key} onClick={() => onSelectFilter(key)}>
              {labels[key]}
            </button>
          ))}
        </div>
        <DirectionalView value={filter} order={LATEST_FILTER_ORDER}>
          {shown.length === 0 && filter !== 'all' ? (
            <p>{emptyMessages[filter]}</p>
          ) : (
            <ol className="episodes" aria-label="Latest episodes">
              {shown.map((episode) => (
                <EpisodeRow key={episode.id} episode={episode} isNew={fresh.has(episode.id)} actions={actions} showPodcast />
              ))}
            </ol>
          )}
        </DirectionalView>
      </>
    )
  }

  return (
    <main className="latest">
      <div className="tray">
        <h1>Latest episodes</h1>
        {statesStatus === 'failed' && <p role="alert">Couldn’t load what you’ve played.</p>}
        {content}
      </div>
    </main>
  )
}
