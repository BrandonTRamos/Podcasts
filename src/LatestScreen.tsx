import { useRef } from 'react'
import { flushSync } from 'react-dom'
import { EmptyState } from './EmptyState'
import { type EpisodeActions, EpisodeRow } from './EpisodeRow'
import { FilterChips } from './FilterChips'
import { Loading } from './Loading'
import { useNewEpisodeIds } from './newEpisodes'
import { groupByDay } from './latestDays'
import { useStartOfToday } from './localDates'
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
 * The newest episodes across every subscription, newest first, under the days
 * they came out, kept current as refreshes find new ones. Quick filters over the list narrow it to those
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

  const today = useStartOfToday()
  const filters = useRef<HTMLDivElement>(null)

  /** The button that asked for this goes, so the focus goes to the filter it chose. */
  function showAll() {
    flushSync(() => onSelectFilter('all'))
    filters.current?.querySelector<HTMLElement>('[aria-pressed="true"]')?.focus()
  }

  let content
  if (episodes.status === 'failed') content = <p role="alert">Couldn’t load the latest episodes.</p>
  else if (episodes.status === 'loading' || !ready) content = <Loading shape="covers">Loading episodes…</Loading>
  else if (episodes.items.length === 0) {
    content = <EmptyState action={{ label: 'Find a podcast', to: 'search' }}>No episodes yet.</EmptyState>
  }
  else {
    const shown = episodes.items.filter(({ id, podcastId, durationSeconds }) => {
      if (filter === 'unplayed') return !listening.get(id)?.played
      if (filter === 'favorites') return podcastOf(podcastId)?.favoriteOrder != null
      if (filter === 'short') return durationSeconds !== null && durationSeconds < 30 * 60
      return true
    })
    const chips = [
      { chip: 'all', label: 'All' },
      { chip: 'unplayed', label: 'Unplayed' },
      { chip: 'favorites', label: 'Favorites' },
      { chip: 'short', label: 'Under 30 min' },
    ] as const
    content = (
      <>
        <FilterChips ref={filters} label="Quick filters" chips={chips} value={filter} onSelect={onSelectFilter} />
        <DirectionalView value={filter} order={LATEST_FILTER_ORDER}>
          {shown.length === 0 && filter !== 'all' ? (
            <EmptyState action={{ label: 'Show all', onClick: showAll }}>{emptyMessages[filter]}</EmptyState>
          ) : (
            <ol className="latest-days" aria-label="Latest episodes">
              {groupByDay(shown, today).map((day) => {
                const headingId = `latest-${day.name.toLowerCase().replace(' ', '-')}`
                return (
                  <li key={day.name}>
                    <h2 id={headingId}>{day.name}</h2>
                    <ol className="episodes" aria-labelledby={headingId}>
                      {day.episodes.map((episode) => (
                        <EpisodeRow
                          key={episode.id}
                          episode={episode}
                          isNew={fresh.has(episode.id)}
                          actions={actions}
                          showPodcast
                          underHeading
                          hideDate={day.name === 'Today' || day.name === 'Yesterday'}
                        />
                      ))}
                    </ol>
                  </li>
                )
              })}
            </ol>
          )}
        </DirectionalView>
      </>
    )
  }

  return (
    <main className="latest">
      <div className="tray">
        <h1>Latest</h1>
        {statesStatus === 'failed' && <p role="alert">Couldn’t load what you’ve played.</p>}
        {content}
      </div>
    </main>
  )
}
