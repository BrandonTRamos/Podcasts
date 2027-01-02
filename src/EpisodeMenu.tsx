import { type Ref, useImperativeHandle, useRef, useState } from 'react'
import { AddToQueueIcon, BroadcastIcon, CheckCircleIcon, DownloadIcon, MoreIcon, OrderIcon, PlayNextIcon, ScissorsIcon, UndoIcon } from './Icons'
import type { AdFree, PreparedEpisodes } from './preparedEpisodes'
import type { ListeningStore } from './listening'
import { Artwork } from './ScreenHeader'
import type { Downloads, DownloadState, Episode } from './services'
import { Sheet, SheetAction, SheetGroup, SheetTile, SheetTiles } from './Sheet'

/** An episode's menu, in a sheet behind its button: in a list's row, and on the episode's page. */
export function EpisodeMenu({
  episode,
  podcastTitle,
  artworkUrl,
  amount,
  played,
  adFree,
  request,
  unavailable,
  download,
  listening,
  downloads,
  onPlayFromHere,
  onPlayOriginal,
  openRef,
}: {
  episode: Episode
  podcastTitle: string | undefined
  artworkUrl: string | null
  /** Its length, or the time left, as `heardOf` words it. */
  amount: string | null
  played: boolean
  adFree?: AdFree
  request?: PreparedEpisodes['request']
  /** It can't be started, as the device is offline and it isn't downloaded. */
  unavailable: boolean
  download: DownloadState
  listening: ListeningStore
  downloads: Downloads
  onPlayFromHere: (episode: Episode) => void
  onPlayOriginal?: (episode: Episode) => void
  /** Given what opens the menu, for a caller with another way to. */
  openRef?: Ref<() => void>
}) {
  const [open, setOpen] = useState(false)
  const button = useRef<HTMLButtonElement>(null)
  useImperativeHandle(openRef, () => () => setOpen(true), [])
  const togglePlayed = () =>
    listening.update(episode.id, episode.podcastId, played ? { played: false, positionSeconds: 0 } : { played: true })
  const removal = removalOf(episode, adFree, request)
  return (
    <div className="more-actions">
      <button
        ref={button}
        type="button"
        className="icon-button"
        aria-label={`More actions for ${episode.title}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen(true)}
      >
        <MoreIcon size={22} />
      </button>
      <Sheet
        open={open}
        onClose={() => setOpen(false)}
        opener={button}
        title={episode.title}
        cover={<Artwork url={artworkUrl} size="mini" />}
        detail={[podcastTitle, amount].filter(Boolean).join(' · ')}
      >
        <SheetTiles>
          <SheetTile icon={<PlayNextIcon size={23} />} onChoose={() => listening.enqueue(episode, 'next')}>Play next</SheetTile>
          <SheetTile icon={<AddToQueueIcon size={23} />} onChoose={() => listening.enqueue(episode, 'last')}>Add to queue</SheetTile>
          {download.status === 'none' && (
            <SheetTile icon={<DownloadIcon size={23} />} onChoose={() => downloads.download(episode)}>Download</SheetTile>
          )}
        </SheetTiles>
        <SheetGroup>
          <SheetAction icon={played ? <UndoIcon size={21} /> : <CheckCircleIcon size={21} />} onChoose={togglePlayed}>
            {played ? 'Mark unplayed' : 'Mark played'}
          </SheetAction>
          {!unavailable && (
            <SheetAction icon={<OrderIcon size={21} />} description="Then every later episode in order"
              onChoose={() => onPlayFromHere(episode)}>
              Play from here
            </SheetAction>
          )}
        </SheetGroup>
        <SheetGroup>
          {removal && (
            <SheetAction icon={<ScissorsIcon size={21} />} description="Prepares an ad-free copy" onChoose={removal.ask}>
              {removal.label}
            </SheetAction>
          )}
          {onPlayOriginal && (
            <SheetAction icon={<BroadcastIcon size={21} />} description="Publisher’s stream, from the start"
              onChoose={() => onPlayOriginal(episode)}>
              Play Original
            </SheetAction>
          )}
        </SheetGroup>
      </Sheet>
    </div>
  )
}

export function PlayOriginalButton({ episode, onPlayOriginal }: { episode: Episode; onPlayOriginal?: (episode: Episode) => void }) {
  return onPlayOriginal ? (
    <button type="button" onClick={() => onPlayOriginal(episode)}>
      Play Original
    </button>
  ) : null
}

/** What asking for an ad-free copy of the episode is called, and how, where that is offered. */
function removalOf(episode: Episode, status?: AdFree, request?: PreparedEpisodes['request']) {
  if (!request || !episode.publishedAt || (status && status !== 'failed' && status !== 'unavailable')) return null
  return { label: status ? 'Retry ad removal' : 'Remove ads', ask: () => request(episode.id) }
}

export function RemovalButton({ episode, status, request }: {
  episode: Episode; status?: AdFree; request?: PreparedEpisodes['request']
}) {
  const removal = removalOf(episode, status, request)
  return removal && <button type="button" onClick={removal.ask}>{removal.label}</button>
}
