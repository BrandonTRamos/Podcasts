import { useLayoutEffect, useRef } from 'react'
import { DownloadedBadge } from './DownloadControl'
import { ShowNotesButton, UnavailableOffline } from './EpisodeRow'
import { formatDuration } from './format'
import { ArrowDownIcon, ArrowUpIcon } from './Icons'
import type { ListeningStatus } from './listening'
import { animates } from './motion'
import type { Episode } from './services'

/** The episodes lined up to play after the current one, in order, for reordering and removing. */
export function QueueScreen({
  queue,
  status,
  podcastTitleOf,
  onPlay,
  onOpen,
  onMove,
  onRemove,
  downloaded,
  unavailable,
}: {
  queue: Episode[]
  status: ListeningStatus
  podcastTitleOf: (podcastId: string) => string | undefined
  onPlay: (episode: Episode) => void
  /** Opens the episode's own screen, with its show notes. */
  onOpen: (episode: Episode) => void
  /** Moves the episode to this place in the queue, counting from 0. */
  onMove: (episodeId: string, index: number) => void
  onRemove: (episodeId: string) => void
  /** Whether the episode is stored on this device. */
  downloaded: (episodeId: string) => boolean
  /** Whether the episode can't play now: the device is offline and it is not downloaded. */
  unavailable: (episodeId: string) => boolean
}) {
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
    onMove(episodeId, index)
  }

  function removeEpisode(episodeId: string) {
    snapshotPositions()
    onRemove(episodeId)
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
              const podcastTitle = podcastTitleOf(episode.podcastId)
              return (
                <li key={episode.id} data-queue-id={episode.id}>
                  <div className="queued-episode">
                    <h2>
                      <button type="button" className="plain" onClick={() => onPlay(episode)} disabled={unavailable(episode.id)}>
                        {episode.title}
                      </button>
                    </h2>
                    <div className="episode-facts">
                      <ShowNotesButton episode={episode} onOpen={onOpen} />
                      <p className="episode-meta">
                        {podcastTitle}
                        {podcastTitle && episode.durationSeconds !== null && ' · '}
                        {episode.durationSeconds !== null && formatDuration(episode.durationSeconds)}
                      </p>
                    </div>
                    {downloaded(episode.id) && <DownloadedBadge />}
                    {unavailable(episode.id) && <UnavailableOffline />}
                  </div>
                  <div className="queued-actions">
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
