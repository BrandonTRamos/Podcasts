import { type MouseEvent, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { DownloadedBadge } from './DownloadControl'
import { type EpisodeActions, UnavailableOffline } from './EpisodeRow'
import { formatDuration } from './format'
import { PlayIcon } from './Icons'
import { MoreActions } from './MoreActions'
import { Artwork } from './ScreenHeader'
import { animates } from './motion'
import type { Episode } from './services'

/**
 * The episodes lined up to play after the current one, in order. Tapping one
 * opens its show notes, its artwork plays it, and its menu moves or removes it.
 */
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
  const headingRef = useRef<HTMLHeadingElement>(null)
  const menuButtons = useRef(new Map<string, HTMLButtonElement>())
  /** Where the focus goes once a move or removal shows: the menu button of the episode with this ID, or the heading. */
  const focusNext = useRef<string | null>(null)
  /** Whether the tap under way began with a menu open, which it closes. */
  const closingMenu = useRef(false)
  const [announcement, setAnnouncement] = useState('')
  const positionsBefore = useRef<Map<string, number> | null>(null)

  function snapshotPositions() {
    const list = listRef.current
    if (!list || !animates()) return
    const map = new Map<string, number>()
    // Within the list, so that the page scrolling meanwhile isn't taken for a move.
    const listTop = list.getBoundingClientRect().top
    for (const item of Array.from(list.querySelectorAll<HTMLLIElement>('li[data-queue-id]'))) {
      map.set(item.dataset.queueId!, item.getBoundingClientRect().top - listTop)
    }
    positionsBefore.current = map
  }

  // Before the slide, whose transforms would mislead the scroll about where the row is.
  useLayoutEffect(() => {
    const next = focusNext.current
    focusNext.current = null
    if (next === null) return
    const target = next === 'heading' ? headingRef.current : menuButtons.current.get(next)
    target?.focus({ preventScroll: true })
    // Focus alone would leave a row under the bars.
    target?.closest('li')?.scrollIntoView?.({ block: 'nearest' })
  }, [queue])

  useLayoutEffect(() => {
    const before = positionsBefore.current
    positionsBefore.current = null
    const list = listRef.current
    if (!before || !list || !animates()) return
    const listTop = list.getBoundingClientRect().top
    for (const item of Array.from(list.querySelectorAll<HTMLLIElement>('li[data-queue-id]'))) {
      const prevTop = before.get(item.dataset.queueId!)
      if (prevTop === undefined) continue
      const delta = prevTop - (item.getBoundingClientRect().top - listTop)
      if (Math.abs(delta) < 0.5) continue
      item.animate([{ transform: `translateY(${delta}px)` }, { transform: 'none' }], {
        duration: 220,
        easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)',
      })
    }
  }, [queue])

  /** A tap on the row that isn't on one of its controls. One that closes an open menu does no more. */
  function openFromCard(event: MouseEvent<HTMLLIElement>, episode: Episode) {
    if (closingMenu.current || (event.target as Element).closest('button, .more-actions-panel')) return
    onOpen(episode)
  }

  function moveEpisode(episode: Episode, index: number) {
    snapshotPositions()
    focusNext.current = episode.id
    listening.moveInQueue(episode.id, index)
    const moved = listening.queue()
    setAnnouncement(`${episode.title}, ${moved.findIndex(({ id }) => id === episode.id) + 1} of ${moved.length}`)
  }

  function removeEpisode(episode: Episode, index: number) {
    snapshotPositions()
    focusNext.current = (queue[index + 1] ?? queue[index - 1])?.id ?? 'heading'
    listening.dequeue(episode.id)
    setAnnouncement('')
  }

  return (
    <main className="queue">
      <div className="tray">
        <h1 ref={headingRef} tabIndex={-1}>Queue</h1>
        {queue.length > 0 && <p className="queue-total">{queueTotal(queue)}</p>}
        {status === 'failed' && <p role="alert">Couldn’t load the queue.</p>}
        {queue.length === 0 ? (
          status === 'loading' ? (
            <p>Loading…</p>
          ) : (
            <p>Nothing queued. Add episodes from their menu with Play next or Add to queue.</p>
          )
        ) : (
          <ol
            ref={listRef}
            className="queued"
            aria-label="Queued episodes"
            onPointerDownCapture={() => {
              closingMenu.current = listRef.current?.querySelector('.more-actions > [aria-expanded="true"]') != null
            }}
          >
            {queue.map((episode, index) => {
              const podcast = podcastOf(episode.podcastId)
              const downloaded = downloads.get(episode.id).status === 'downloaded'
              const unavailable = !online && !downloaded
              return (
                <li key={episode.id} data-queue-id={episode.id} onClick={(event) => openFromCard(event, episode)}>
                  <button
                    type="button"
                    className="queued-play"
                    aria-label={`Play ${episode.title}`}
                    onClick={() => onPlay(episode)}
                    disabled={unavailable}
                  >
                    <Artwork url={podcast?.artworkUrl ?? null} />
                    <span className="queued-play-mark">
                      <PlayIcon size={14} />
                    </span>
                  </button>
                  <div className="queued-episode">
                    <h2>
                      <button type="button" className="plain" onClick={() => onOpen(episode)}>
                        {episode.title}
                      </button>
                    </h2>
                    <p className="episode-meta">
                      {podcast?.title}
                      {podcast?.title && hasLength(episode) && ' · '}
                      {hasLength(episode) && <span>{formatDuration(episode.durationSeconds)}</span>}
                    </p>
                    {downloaded && <DownloadedBadge />}
                    {unavailable && <UnavailableOffline />}
                  </div>
                  <MoreActions
                    label={`More actions for ${episode.title}`}
                    buttonRef={(button) => {
                      if (button) menuButtons.current.set(episode.id, button)
                      else menuButtons.current.delete(episode.id)
                    }}
                  >
                    <button type="button" onClick={() => onOpen(episode)}>
                      View show notes
                    </button>
                    <button type="button" onClick={() => moveEpisode(episode, index - 1)} disabled={index === 0}>
                      Move up
                    </button>
                    <button type="button" onClick={() => moveEpisode(episode, index + 1)} disabled={index === queue.length - 1}>
                      Move down
                    </button>
                    <button type="button" onClick={() => removeEpisode(episode, index)}>
                      Remove
                    </button>
                  </MoreActions>
                </li>
              )
            })}
          </ol>
        )}
        <div role="status" className="visually-hidden">{announcement}</div>
      </div>
    </main>
  )
}

/** Whether the episode's length is known. A feed can also give it as 0. */
function hasLength(episode: Episode): episode is Episode & { durationSeconds: number } {
  return episode.durationSeconds !== null && episode.durationSeconds > 0
}

/** How many episodes are queued and, if every length is known, how long they are in all. */
function queueTotal(queue: Episode[]) {
  const count = queue.length === 1 ? '1 episode' : `${queue.length} episodes`
  if (!queue.every(hasLength)) return count
  return `${count} · ${formatDuration(queue.reduce((total, episode) => total + episode.durationSeconds, 0))}`
}
