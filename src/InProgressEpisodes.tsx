import { useMemo } from 'react'
import { type EpisodeActions, EpisodeRow } from './EpisodeRow'
import { isInProgress } from './episodes'
import { useEpisodeList } from './lists'
import { Loading } from './Loading'
import type { DataApi } from './services'

/**
 * Every episode started but not finished, whatever its podcast, the one
 * listened to last first. Kept current as any device plays them; one finished
 * or marked played on this device leaves at once.
 */
export function InProgressEpisodes({
  data,
  actions,
  hasBooks,
}: {
  data: Pick<DataApi, 'observeInProgress'>
  actions: EpisodeActions
  hasBooks: boolean
}) {
  const { listening } = actions
  const { list: started, statesStatus, ready } = useEpisodeList(data, data.observeInProgress, actions)
  const sorted = useMemo(
    () =>
      started.status === 'loaded'
        ? started.items
            .map((entry) => ({ entry, at: Date.parse(entry.state.updatedAt) }))
            .sort((a, b) => b.at - a.at)
            .map(({ entry }) => entry)
        : [],
    [started],
  )

  if (started.status === 'failed') return <p role="alert">Couldn’t load the episodes in progress.</p>
  if (started.status === 'loading' || !ready) return <Loading>Loading episodes…</Loading>

  const shown = sorted.filter(({ episode }) => isInProgress(listening.get(episode.id)))

  return (
    <>
      {statesStatus === 'failed' && <p role="alert">Couldn’t load what you’ve played.</p>}
      {shown.length === 0 ? (
        <p className="in-progress-empty">
          {hasBooks ? 'No episodes in progress.' : 'Nothing in progress. Episodes you start and don’t finish show here.'}
        </p>
      ) : (
        <ol className="episodes tray" aria-label="In progress">
          {shown.map(({ episode }) => (
            <EpisodeRow key={episode.id} episode={episode} actions={actions} showPodcast />
          ))}
        </ol>
      )}
    </>
  )
}
