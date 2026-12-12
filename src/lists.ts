import { useEffect, useState } from 'react'
import { useDownloadUpdates } from './downloads'
import type { EpisodeActions } from './EpisodeRow'
import { useEpisodeStatesOfEach } from './listening'
import type { Episode, InProgressEpisode, Observer } from './services'

export type LoadState<T> = { status: 'loading' } | { status: 'failed' } | { status: 'loaded'; items: T[] }
type Observe<T> = (observer: Observer<T[]>) => () => void

/** A pull to refresh replaces the data object, even when its methods are unchanged. */
export function useList<T>(data: object, observe: Observe<T>) {
  const [list, setList] = useState<LoadState<T>>({ status: 'loading' })
  useEffect(() => observe({
    next: (items) => setList({ status: 'loaded', items }),
    error: () => setList({ status: 'failed' }),
  }), [data, observe])
  return list
}

/** Wait for resume positions once. A podcast joining a visible list mustn't hide it again. */
export function useEpisodeList<T extends Episode | InProgressEpisode>(
  data: object,
  observe: Observe<T>,
  { listening, downloads }: EpisodeActions,
) {
  useDownloadUpdates(downloads)
  const list = useList(data, observe)
  const [ready, setReady] = useState(false)
  const statesStatus = useEpisodeStatesOfEach(listening, list.status === 'loaded' ? list.items : null)
  if (list.status === 'loaded' && statesStatus !== 'loading' && !ready) setReady(true)
  return { list, statesStatus, ready }
}
