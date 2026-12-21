import { type MouseEvent, type ReactNode, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { DownloadedBadge } from './DownloadControl'
import { type EpisodeActions, UnavailableOffline } from './EpisodeRow'
import { formatDuration } from './format'
import { HandleIcon, PlayIcon } from './Icons'
import { useListDrag, type Zone } from './listDrag'
import { MoreActions } from './MoreActions'
import { Artwork } from './ScreenHeader'
import { animates } from './motion'
import type { Episode } from './services'

/**
 * Where a dragged episode would land: beside these neighbors, by ID, so that
 * the queue can change meanwhile. With neither, it is its own place.
 */
interface Place {
  above?: string
  below?: string
}

/**
 * The episodes lined up to play after the current one, in order. Tapping one
 * opens its show notes, and its artwork plays it. Its handle drags it to
 * another place, and tapped, opens a menu that moves or removes it.
 */
export function QueueScreen({ actions }: { actions: EpisodeActions }) {
  const { listening, downloads, onOpen } = actions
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

  const { drag, bind, ghost } = useListDrag<Episode, Place>({
    container: listRef,
    press: { hold: false, cancelWhenHidden: true },
    // What a row scrolled to is kept clear of.
    covered() {
      const row = listRef.current?.querySelector('li')
      const style = row && getComputedStyle(row)
      return { top: parseFloat(style?.scrollMarginTop ?? '') || 0, bottom: parseFloat(style?.scrollMarginBottom ?? '') || 0 }
    },
    pickUp(id) {
      const item = queue.find((episode) => episode.id === id)
      return item && { item, origin: {} }
    },
    targetAt: (zones, y, { row }) => placeAt(zones, y, listening.queue(), row),
    same: (a, b) => a.above === b.above && a.below === b.below,
    onDrop({ id }, place) {
      const now = listening.queue()
      const index = indexOf(place, now, id)
      if (index === null || index === now.findIndex((episode) => episode.id === id)) return
      setAnnouncement('')
      listening.moveInQueue(id, index)
    },
    // At once, so that nothing that happens as it glides into place can lose or misplace it.
    dropOnRelease: true,
  })

  /** The row of the episode being dragged, if it is still queued. */
  const heldAt = drag ? queue.findIndex((episode) => episode.id === drag.row) : -1
  const rows: ReactNode[] = queue.flatMap((episode, index) =>
    index === heldAt
      ? []
      : [
          <li
            key={episode.id}
            data-queue-id={episode.id}
            data-drop="row"
            data-flip={episode.id}
            onClick={(event) => openFromCard(event, episode)}
          >
            <QueuedEpisode episode={episode} actions={actions} />
            {menuOf(episode, index)}
          </li>,
        ],
  )
  if (drag) {
    if (heldAt !== -1) {
      // Let go, it has been moved already, or goes back.
      const gapAt = (drag.settling ? null : indexOf(drag.target, queue, drag.row)) ?? heldAt
      rows.splice(
        gapAt,
        0,
        <li key="drop-gap" className="drop-gap" data-drop="gap" data-flip="gap" style={{ height: drag.height }} aria-hidden="true" />,
      )
    }
    // Kept in the page for the touch that holds it, even once off the queue. First, where no change to the queue moves it.
    rows.unshift(
      <li key={drag.row} hidden data-flip={drag.row}>
        <QueuedEpisode episode={drag.item} actions={actions} />
        {menuOf(drag.item, heldAt)}
      </li>,
    )
  }

  function menuOf(episode: Episode, index: number) {
    return (
      <MoreActions
        label={`More actions for ${episode.title}`}
        icon={<HandleIcon size={22} />}
        handle={bind(episode.id)}
        closed={drag !== null}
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
    )
  }

  return (
    <main className={drag ? 'queue dragging' : 'queue'}>
      <div className="tray">
        <h1 ref={headingRef} tabIndex={-1}>Queue</h1>
        {queue.length > 0 && <p className="queue-total">{queueTotal(queue)}</p>}
        {status === 'failed' && <p role="alert">Couldn’t load the queue.</p>}
        {queue.length === 0 &&
          (status === 'loading' ? (
            <p>Loading…</p>
          ) : (
            <p>Nothing queued. Add episodes from their menu with Play next or Add to queue.</p>
          ))}
        {rows.length > 0 && (
          <ol
            ref={listRef}
            className="queued"
            aria-label="Queued episodes"
            onPointerDownCapture={() => {
              closingMenu.current = listRef.current?.querySelector('.more-actions > [aria-expanded="true"]') != null
            }}
          >
            {rows}
          </ol>
        )}
        <div role="status" className="visually-hidden">{announcement}</div>
      </div>
      {drag && (
        <div
          ref={ghost}
          className="dragged-episode"
          aria-hidden="true"
          inert
          hidden={heldAt === -1 && !drag.settling}
          style={{ width: drag.width }}
        >
          <ol className="queued">
            <li className="dragged-card">
              <QueuedEpisode episode={drag.item} actions={actions} />
              <MoreActions icon={<HandleIcon size={22} />}>{null}</MoreActions>
            </li>
          </ol>
        </div>
      )}
    </main>
  )
}

/** A queued episode as its row shows it, all but the row's handle. */
function QueuedEpisode({ episode, actions }: { episode: Episode; actions: EpisodeActions }) {
  const { downloads, online, onOpen, onPlay, podcastOf } = actions
  const podcast = podcastOf(episode.podcastId)
  const downloaded = downloads.get(episode.id).status === 'downloaded'
  const unavailable = !online && !downloaded
  return (
    <>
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
    </>
  )
}

/** Where a dragged episode would land with the finger at `y`, or null if nowhere new. Past either end is that end. */
function placeAt(zones: Zone[], y: number, queue: Episode[], dragged: string): Place | null {
  const zone = zones.find(({ bottom }) => y < bottom) ?? zones.at(-1)
  if (!zone || zone.data.drop === 'gap') return null
  const others = queue.filter(({ id }) => id !== dragged)
  const over = others.findIndex(({ id }) => id === zone.data.queueId)
  if (over === -1) return null
  const index = y < (zone.top + zone.bottom) / 2 ? over : over + 1
  if (index === queue.findIndex(({ id }) => id === dragged)) return {}
  return { above: others[index - 1]?.id, below: others[index]?.id }
}

/** The index of a place in the queue as it is now, the dragged episode left out: below the neighbor above it, or else above the other. */
function indexOf({ above, below }: Place, queue: Episode[], dragged: string): number | null {
  const others = queue.filter(({ id }) => id !== dragged)
  const after = others.findIndex(({ id }) => id === above)
  if (after !== -1) return after + 1
  const before = others.findIndex(({ id }) => id === below)
  return before === -1 ? null : before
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
