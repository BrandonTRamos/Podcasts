import { memo, type ReactNode } from 'react'
import { DownloadControl, DownloadedBadge } from './DownloadControl'
import { formatDate, formatDuration } from './format'
import { InfoIcon, OrderIcon, PauseIcon, PlayIcon } from './Icons'
import { Artwork } from './ScreenHeader'
import type { ListeningStore } from './listening'
import { MoreActions } from './MoreActions'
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
  onPlayFromHere: (episode: Episode) => void
  onPlay: (episode: Episode) => void
  player: Pick<Player, 'pause' | 'subscribe'>
  onOpen: (episode: Episode) => void
  setAdded: (episode: Episode, added: boolean) => void
}

export function EpisodeRow({ episode, actions, isNew = false, showPodcast = false, canAdd = false }: RowProps) {
  const podcast = showPodcast ? actions.podcastOf(episode.podcastId) : undefined
  return (
    <Row
      episode={episode}
      state={actions.listening.get(episode.id)}
      download={actions.downloads.get(episode.id)}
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
      onPlayFromHere={actions.onPlayFromHere}
      onOpen={actions.onOpen}
      setAdded={actions.setAdded}
    />
  )
}

/**
 * One episode in a list: its title (tap to play, as the play button
 * beside its length does), its date, how far through it is, and whether it is queued or
 * downloaded. While it plays, that button pauses it instead. The "i" beside
 * that button and "View show notes" in More actions both open the episode’s
 * notes. The menu also offers playback, queue and download controls.
 * Shows its podcast's title and artwork too when the list mixes podcasts.
 * On its podcast's own screen it has an Add button as well, which puts it in
 * the podcast's Recently Added, or, once added, takes it back out.
 */
const Row = memo(function Row({
  episode,
  state,
  download,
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
  onPlayFromHere,
  onOpen,
  setAdded,
}: {
  episode: Episode
  state: EpisodeState | undefined
  download: DownloadState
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
  return (
    <li className={className}>
      {showPodcast && <Artwork url={artworkUrl} />}
      <EpisodeRowMain
        episode={episode}
        podcastTitle={podcastTitle}
        playing={playing}
        unavailable={unavailable}
        onTitleClick={() => onPlay(episode)}
        onPause={player.pause}
        onOpen={onOpen}
        lineDetails={
          <>
            <ListeningProgress episode={episode} state={state} isNew={isNew} />
            {state?.queueOrder != null && <span className="episode-queued">Queued</span>}
            {download.status === 'downloaded' && <DownloadedBadge />}
          </>
        }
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
      <MoreActions>
        {!unavailable && (
          <button type="button" className="play-from-here" onClick={() => onPlayFromHere(episode)}>
            <OrderIcon />
            Play from here
          </button>
        )}
        <button type="button" onClick={() => onOpen(episode)}>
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
    </li>
  )
})

/**
 * The shared core of an episode row: its tappable title, metadata line,
 * play/pause circle and show-notes button (with caller-supplied trailing line
 * details), and offline notice (with optional footer below).
 */
export function EpisodeRowMain<E extends Episode>({
  episode,
  podcastTitle,
  playing,
  unavailable,
  onTitleClick,
  titleDisabled = unavailable,
  onPause,
  onOpen,
  lineDetails,
  footer,
}: {
  episode: E
  podcastTitle?: string
  playing: boolean
  unavailable: boolean
  onTitleClick: () => void
  titleDisabled?: boolean
  onPause: () => void
  onOpen: (episode: E) => void
  lineDetails?: ReactNode
  footer?: ReactNode
}) {
  return (
    <div className="episode-row-main">
      <h2>
        <button type="button" className="plain" onClick={onTitleClick} disabled={titleDisabled}>
          {episode.title}
        </button>
      </h2>
      <EpisodeMeta episode={episode} podcastTitle={podcastTitle} withDuration={false} />
      <div className="episode-line">
        {playing ? (
          <button type="button" className="play-circle" onClick={onPause} aria-label={`Pause ${episode.title}`}>
            <PauseIcon size={16} />
          </button>
        ) : (
          // A second pointer target for the title action. The title carries it for everyone else.
          <button type="button" className="play-circle" tabIndex={-1} aria-hidden="true" onClick={onTitleClick} disabled={unavailable}>
            <PlayIcon size={16} />
          </button>
        )}
        <ShowNotesButton episode={episode} onOpen={onOpen} />
        {lineDetails}
      </div>
      {unavailable && <UnavailableOffline />}
      {footer}
    </div>
  )
}

/**
 * Opens an episode's show notes: the small "i" wherever an episode is shown.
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

/** An episode's podcast (when given), date and (unless left out) duration, those it has, run together. */
export function EpisodeMeta({
  episode,
  podcastTitle,
  withDuration = true,
}: {
  episode: Episode
  podcastTitle?: string
  withDuration?: boolean
}) {
  const parts = [
    podcastTitle && <span key="podcast">{podcastTitle}</span>,
    episode.publishedAt && (
      <time key="date" dateTime={episode.publishedAt}>
        {formatDate(episode.publishedAt)}
      </time>
    ),
    withDuration && episode.durationSeconds !== null && <span key="duration">{formatDuration(episode.durationSeconds)}</span>,
  ].filter(Boolean)
  if (parts.length === 0) return null
  return <p className="episode-meta">{parts.flatMap((part, i) => (i === 0 ? [part] : [' · ', part]))}</p>
}

/**
 * The episode's length, then played, or new if it is; or, part-played, how
 * far through it is. Any other never started has its length alone.
 */
function ListeningProgress({
  episode,
  state,
  isNew,
}: {
  episode: Episode
  state: EpisodeState | undefined
  isNew: boolean
}) {
  const duration = episode.durationSeconds
  const length = duration !== null && <span>{formatDuration(duration)}</span>
  if (state?.played || !state || state.positionSeconds <= 0) {
    return (
      <>
        {length}
        {state?.played ? <span className="episode-played">Played</span> : isNew && <span className="episode-new">New</span>}
      </>
    )
  }
  if (duration === null || duration <= 0) {
    return <span>{formatDuration(state.positionSeconds)} in</span>
  }
  const position = Math.min(state.positionSeconds, duration)
  return (
    <span className="episode-progress">
      <progress aria-label="Listened" max={duration} value={position} />
      <span>{formatDuration(duration - position)} left</span>
    </span>
  )
}
