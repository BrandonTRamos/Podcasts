import { useLayoutEffect, useRef, useSyncExternalStore } from 'react'
import { DownloadedBadge } from './DownloadControl'
import { type EpisodeActions, ShowNotesButton, UnavailableOffline } from './EpisodeRow'
import { formatDuration } from './format'
import { ArrowDownIcon, ArrowUpIcon } from './Icons'
import { Artwork } from './ScreenHeader'
import { animates } from './motion'

/** The episodes lined up to play after the current one, in order, for reordering and removing. */
export function QueueScreen({ actions }: { actions: EpisodeActions }) {
  const { listening, downloads, online, onOpen, onPlay, podcastOf } = actions
  useSyncExternalStore(listening.subscribe, listening.getVersion)
  const queue = listening.queue()
  // Only re-render when a queued episode's downloaded status flips, not on every download byte tick.
  useSyncExternalStore(downloads.subscribe, () =>
    queue.map((episode) => (downloads.get(episode.id).status === 'downloaded' ? '1' : '0')).join(''),
  )
  const status = listening.queueStatus()
  const listRef = useRef<HTMLOListElement>(null)
  const positionsBefore = useRef<Map<string, number> | null>(null)

  function snapshotPositions() {
    const list = listRef.current
    if (!list || !animates()) return
    const map = new Map<string, number>()
    for (const item of Array.from(list.querySelectorAll<HTMLLIElement>('li[data-queue-id]'))) {
      map.set(item.dataset.queueId!, item.getBoundingClientRect().top)
    }
    positionsBefore.current = map
  }

  useLayoutEffect(() => {
    const before = positionsBefore.current
    positionsBefore.current = null
    const list = listRef.current
    if (!before || !list || !animates()) return
    for (const item of Array.from(list.querySelectorAll<HTMLLIElement>('li[data-queue-id]'))) {
      const prevTop = before.get(item.dataset.queueId!)
      if (prevTop === undefined) continue
      const delta = prevTop - item.getBoundingClientRect().top
      if (Math.abs(delta) < 0.5) continue
      item.animate([{ transform: `translateY(${delta}px)` }, { transform: 'none' }], {
        duration: 220,
        easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)',
      })
    }
  }, [queue])

  function moveEpisode(episodeId: string, index: number) {
    snapshotPositions()
    listening.moveInQueue(episodeId, index)
  }

  function removeEpisode(episodeId: string) {
    snapshotPositions()
    listening.dequeue(episodeId)
  }

  return (
    <main className="queue">
      <div className="tray">
        <h1>Queue</h1>
        {status === 'failed' && <p role="alert">Couldn’t load the queue.</p>}
        {queue.length === 0 ? (
          status === 'loading' ? <p>Loading…</p> : <p>Nothing queued.</p>
        ) : (
          <ol ref={listRef} className="queued" aria-label="Queued episodes">
            {queue.map((episode, index) => {
              const podcast = podcastOf(episode.podcastId)
              const downloaded = downloads.get(episode.id).status === 'downloaded'
              const unavailable = !online && !downloaded
              return (
                <li key={episode.id} data-queue-id={episode.id}>
                  <Artwork url={podcast?.artworkUrl ?? null} />
                  <div className="queued-episode">
                    <h2>
                      <button type="button" className="plain" onClick={() => onPlay(episode)} disabled={unavailable}>
                        {episode.title}
                      </button>
                    </h2>
                    <p className="episode-meta">
                      {podcast?.title}
                      {podcast?.title && episode.durationSeconds !== null && ' · '}
                      {episode.durationSeconds !== null && formatDuration(episode.durationSeconds)}
                    </p>
                    {downloaded && <DownloadedBadge />}
                    {unavailable && <UnavailableOffline />}
                  </div>
                  <div className="queued-actions">
                    <ShowNotesButton episode={episode} onOpen={onOpen} />
                    <button
                      type="button"
                      className="icon-button"
                      onClick={() => moveEpisode(episode.id, index - 1)}
                      disabled={index === 0}
                      aria-label="Move up"
                    >
                      <ArrowUpIcon />
                    </button>
                    <button
                      type="button"
                      className="icon-button"
                      onClick={() => moveEpisode(episode.id, index + 1)}
                      disabled={index === queue.length - 1}
                      aria-label="Move down"
                    >
                      <ArrowDownIcon />
                    </button>
                    <button type="button" onClick={() => removeEpisode(episode.id)}>
                      Remove
                    </button>
                  </div>
                </li>
              )
            })}
          </ol>
        )}
      </div>
    </main>
  )
}
