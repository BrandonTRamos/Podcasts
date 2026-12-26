import { type ComponentProps, memo, type MouseEvent, type ReactNode, useRef } from 'react'
import { DownloadControl, DownloadedBadge } from './DownloadControl'
import { formatDate, formatDuration, formatListDate, hasLength } from './format'
import { InfoIcon, OrderIcon, PauseIcon, PlayIcon } from './Icons'
import { Artwork } from './ScreenHeader'
import type { ListeningStore } from './listening'
import { MoreActions } from './MoreActions'
import { panelIsOpen } from './openPanels'
import { adFreeStatus, type AdFree, type PreparedEpisodes } from './preparedEpisodes'
import type { Downloads, DownloadState, Episode, EpisodeState, Player, Podcast } from './services'

interface RowProps {
  episode: Episode
  actions: EpisodeActions
  isNew?: boolean
  showPodcast?: boolean
  canAdd?: boolean
}

/** Shared by episode lists. Rows read their own listening and download snapshots. */
export interface EpisodeActions {
  listening: ListeningStore
  podcastOf: (id: string) => Podcast | undefined
  downloads: Downloads
  playingId: string | null
  online: boolean
  prepared?: PreparedEpisodes
  onPlayFromHere: (episode: Episode) => void
  onPlay: (episode: Episode) => void
  onPlayOriginal?: (episode: Episode) => void
  player: Pick<Player, 'pause' | 'subscribe'>
  onOpen: (episode: Episode) => void
  setAdded: (episode: Episode, added: boolean) => void
}

export function EpisodeRow({ episode, actions, isNew = false, showPodcast = false, canAdd = false }: RowProps) {
  const podcast = showPodcast ? actions.podcastOf(episode.podcastId) : undefined
  const download = actions.downloads.get(episode.id)
  return (
    <Row
      episode={episode}
      state={actions.listening.get(episode.id)}
      download={download}
      adFree={adFreeStatus(actions.prepared, episode.id, download)}
      playing={actions.playingId === episode.id}
      online={actions.online}
      podcastTitle={podcast?.title}
      artworkUrl={podcast?.artworkUrl ?? null}
      showPodcast={showPodcast}
      isNew={isNew}
      canAdd={canAdd}
      listening={actions.listening}
      downloads={actions.downloads}
      player={actions.player}
      onPlay={actions.onPlay}
      onPlayOriginal={actions.onPlayOriginal}
      onPlayFromHere={actions.onPlayFromHere}
      onOpen={actions.onOpen}
      setAdded={actions.setAdded}
    />
  )
}

/**
 * One episode in a list. Tapping it opens its show notes, and only its play
 * button plays it. Its menu also offers playback, queue and download controls.
 * Shows its podcast's title and artwork too when the list mixes podcasts.
 * On its podcast's own screen it has an Add button as well, which puts it in
 * the podcast's Recently Added, or, once added, takes it back out.
 */
const Row = memo(function Row({
  episode,
  state,
  download,
  adFree,
  playing,
  online,
  podcastTitle,
  artworkUrl,
  showPodcast,
  isNew,
  canAdd,
  listening,
  downloads,
  player,
  onPlay,
  onPlayOriginal,
  onPlayFromHere,
  onOpen,
  setAdded,
}: {
  episode: Episode
  state: EpisodeState | undefined
  download: DownloadState
  adFree?: AdFree
  playing: boolean
  online: boolean
  podcastTitle: string | undefined
  artworkUrl: string | null
  showPodcast: boolean
  isNew: boolean
  canAdd: boolean
  listening: ListeningStore
  downloads: Downloads
  player: Pick<Player, 'pause' | 'subscribe'>
  onPlay: (episode: Episode) => void
  onPlayOriginal?: (episode: Episode) => void
  onPlayFromHere: (episode: Episode) => void
  onOpen: (episode: Episode) => void
  setAdded: (episode: Episode, added: boolean) => void
}) {
  const played = state?.played ?? false
  const unavailable = !online && download.status !== 'downloaded'
  const added = state?.addedAt != null
  const togglePlayed = () =>
    listening.update(episode.id, episode.podcastId, played ? { played: false, positionSeconds: 0 } : { played: true })
  const className = [
    'episode-row',
    showPodcast && 'episode-row-with-artwork',
    canAdd && 'episode-row-with-add',
    played && 'episode-row-played',
  ]
    .filter(Boolean)
    .join(' ')
  const open = () => onOpen(episode)
  const more = (
    <MoreActions label={`More actions for ${episode.title}`}>
      {!unavailable && (
        <button type="button" className="play-from-here" onClick={() => onPlayFromHere(episode)}>
          <OrderIcon />
          Play from here
        </button>
      )}
      <PlayOriginalButton episode={episode} onPlayOriginal={onPlayOriginal} />
      <button type="button" onClick={open}>
        View show notes
      </button>
      <button type="button" onClick={togglePlayed}>
        {played ? 'Mark unplayed' : 'Mark played'}
      </button>
      <button type="button" onClick={() => listening.enqueue(episode, 'next')}>
        Play next
      </button>
      <button type="button" onClick={() => listening.enqueue(episode, 'last')}>
        Add to queue
      </button>
      {download.status === 'none' && (
        <button type="button" onClick={() => downloads.download(episode)}>
          Download
        </button>
      )}
    </MoreActions>
  )
  return (
    <EpisodeCard className={className} onOpen={open}>
      {showPodcast && <Artwork url={artworkUrl} />}
      <EpisodeRowMain
        episode={episode}
        adFree={adFree}
        podcastTitle={podcastTitle}
        state={state}
        playing={playing}
        unavailable={unavailable}
        onPlay={() => onPlay(episode)}
        onPause={player.pause}
        onOpen={open}
        details={
          <>
            {played ? (
              <span className="episode-played">Played</span>
            ) : (
              isNew && !hasStarted(state) && <span className="episode-new">New</span>
            )}
            {state?.queueOrder != null && <span className="episode-queued">Queued</span>}
            {download.status === 'downloaded' && <DownloadedBadge />}
          </>
        }
        more={!canAdd && more}
        footer={
          download.status !== 'none' && download.status !== 'downloaded' ? (
            <DownloadControl download={download} onDownload={() => downloads.download(episode)} />
          ) : undefined
        }
      />
      {canAdd && (
        <button
          type="button"
          className={added ? 'add-pill added' : 'add-pill outline'}
          aria-label={`Add ${episode.title}`}
          aria-pressed={added}
          onClick={() => setAdded(episode, !added)}
        >
          {added ? 'Added' : 'Add'}
        </button>
      )}
      {canAdd && more}
    </EpisodeCard>
  )
})

/**
 * An episode's entry in a list. A tap anywhere on it opens the episode, as its
 * title does, unless on another control. One that closes an open menu does no more.
 */
export function EpisodeCard({ onOpen, children, ...item }: { onOpen: () => void } & Omit<ComponentProps<'li'>, 'onClick' | 'onPointerDownCapture'>) {
  const closingMenu = useRef(false)

  function handleClick(event: MouseEvent) {
    if (closingMenu.current || (event.target as Element).closest('button')) return
    onOpen()
  }

  return (
    <li
      {...item}
      onPointerDownCapture={() => {
        closingMenu.current = panelIsOpen()
      }}
      onClick={handleClick}
    >
      {children}
    </li>
  )
}

/**
 * The shared core of an episode's card: its podcast (when given) and date, its
 * title, which opens it, and its play button. Beside that go the caller's
 * details and menu, and below it the offline notice and any footer.
 */
export function EpisodeRowMain({
  episode,
  adFree,
  podcastTitle,
  state,
  playing,
  unavailable,
  onPlay,
  onPause,
  onOpen,
  details,
  more,
  footer,
}: {
  episode: Episode
  adFree?: AdFree
  podcastTitle?: string
  state?: EpisodeState
  playing: boolean
  /** It can't be started, as the device is offline and it isn't downloaded. */
  unavailable: boolean
  onPlay: () => void
  onPause: () => void
  onOpen: () => void
  details?: ReactNode
  more?: ReactNode
  footer?: ReactNode
}) {
  return (
    <div className="episode-row-main">
      <EpisodeMeta episode={episode} podcastTitle={podcastTitle} adFree={adFree} inList />
      <h2>
        <button type="button" className="plain" onClick={onOpen}>
          {episode.title}
        </button>
      </h2>
      <div className="episode-line">
        <div className="episode-facts">
          <PlayPill
            episode={episode}
            state={state}
            playing={playing}
            disabled={unavailable && !playing}
            onClick={playing ? onPause : onPlay}
          />
          {details}
        </div>
        {more}
      </div>
      {unavailable && <UnavailableOffline />}
      {footer}
    </div>
  )
}

/** Whether an episode has a place to carry on from. */
const hasStarted = (state: EpisodeState | undefined): state is EpisodeState =>
  state !== undefined && !state.played && state.positionSeconds > 0

/**
 * Plays an episode, or pauses it while it plays. Says how much there is to
 * hear: its length, or what is left once started. With no known length, says
 * how far in it is, or just "Play".
 */
function PlayPill({
  episode,
  state,
  playing,
  disabled,
  onClick,
}: {
  episode: Episode
  state: EpisodeState | undefined
  playing: boolean
  disabled: boolean
  onClick: () => void
}) {
  const duration = hasLength(episode) ? episode.durationSeconds : null
  const position = hasStarted(state) ? Math.min(state.positionSeconds, duration ?? Infinity) : null
  let amount: string | null = null
  if (duration === null) amount = position === null ? null : `${formatDuration(position)} in`
  else amount = position === null ? formatDuration(duration) : `${formatDuration(duration - position)} left`
  const action = `${playing ? 'Pause' : 'Play'} ${episode.title}`
  return (
    <button
      type="button"
      className="play-pill"
      aria-label={amount === null ? action : `${action}, ${amount}`}
      disabled={disabled}
      onClick={onClick}
    >
      {playing ? <PauseIcon size={16} /> : <PlayIcon size={16} />}
      {duration !== null && position !== null && <progress aria-hidden="true" max={duration} value={position} />}
      {amount ?? (playing ? 'Pause' : 'Play')}
    </button>
  )
}

export function PlayOriginalButton({ episode, onPlayOriginal }: { episode: Episode; onPlayOriginal?: (episode: Episode) => void }) {
  return onPlayOriginal ? (
    <button type="button" onClick={() => onPlayOriginal(episode)}>
      Play Original
    </button>
  ) : null
}

/**
 * Opens an episode's show notes: the small "i" where tapping the episode itself plays it, as on Downloads.
 * Named for its episode, so those in a list are told apart.
 */
export function ShowNotesButton<E extends { title: string }>({ episode, onOpen }: { episode: E; onOpen: (episode: E) => void }) {
  return (
    <button
      type="button"
      className="show-notes-button"
      onClick={() => onOpen(episode)}
      aria-label={`Show notes for ${episode.title}`}
    >
      <InfoIcon size={24} />
    </button>
  )
}

/** Marks an episode that can't play while the device is offline, as it is not downloaded. */
export function UnavailableOffline() {
  return <p className="episode-unavailable">Not available offline</p>
}

/**
 * An episode's podcast (when given), date and duration, those it has, run
 * together. In a list the date is a short one, and the play button has the duration.
 */
export function EpisodeMeta({
  episode,
  podcastTitle,
  adFree,
  inList = false,
}: {
  episode: Episode
  podcastTitle?: string
  adFree?: AdFree
  inList?: boolean
}) {
  const parts = [
    podcastTitle && <span key="podcast">{podcastTitle}</span>,
    episode.publishedAt && (
      <time key="date" dateTime={episode.publishedAt}>
        {inList ? formatListDate(episode.publishedAt) : formatDate(episode.publishedAt)}
      </time>
    ),
    !inList && episode.durationSeconds !== null && <span key="duration">{formatDuration(episode.durationSeconds)}</span>,
    adFree && <AdFreeBadge key="ad-free" status={adFree} />,
  ].filter(Boolean)
  if (parts.length === 0) return null
  return <p className="episode-meta">{parts.flatMap((part, i) => (i === 0 ? [part] : [' · ', part]))}</p>
}

const labels = {
  downloaded: ['Ad-free', 'Saved on this device.'],
  ready: ['Ad-free ready', 'Available online with automatic ad skipping enabled.'],
  online: ['Ad-free online', 'The current download is unchanged.'],
}

export function AdFreeBadge({ status }: { status: AdFree }) {
  const [label, hint] = labels[status]
  return (
    <span className="episode-ad-free">
      {label}<span className="visually-hidden">. {hint}</span>
    </span>
  )
}
