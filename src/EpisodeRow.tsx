import { type ComponentProps, Fragment, memo, type MouseEvent, type ReactNode, useContext, useRef } from 'react'
import { useEpisodeDownload } from './downloads'
import { DownloadControl } from './DownloadControl'
import { EpisodeMenu } from './EpisodeMenu'
import { formatDuration, hasLength } from './format'
import { LocalDates } from './localDates'
import { CheckIcon, InfoIcon, PlusIcon } from './Icons'
import { PodcastArtwork } from './ScreenHeader'
import type { ListeningStore } from './listening'
import { useLongPress } from './longPress'
import { panelIsOpen } from './openPanels'
import { PlayRing } from './PlayRing'
import { adFreeStatus, type AdFree, type PreparedEpisodes } from './preparedEpisodes'
import type { Downloads, DownloadState, Episode, EpisodeState, Player, Podcast } from './services'

interface RowProps {
  episode: Episode
  actions: EpisodeActions
  isNew?: boolean
  showPodcast?: boolean
  canAdd?: boolean
  /** The list is under a heading of its own, which its titles then come below. */
  underHeading?: boolean
  /** That heading gives the day. */
  hideDate?: boolean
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

export function EpisodeRow({ episode, actions, isNew = false, showPodcast = false, canAdd = false, underHeading = false, hideDate = false }: RowProps) {
  const podcast = showPodcast ? actions.podcastOf(episode.podcastId) : undefined
  const download = useEpisodeDownload(actions.downloads, episode.id)
  return (
    <Row
      episode={episode}
      state={actions.listening.get(episode.id)}
      download={download}
      request={actions.prepared?.request}
      adFree={adFreeStatus(actions.prepared, episode.id, download)}
      playing={actions.playingId === episode.id}
      online={actions.online}
      podcastTitle={podcast?.title}
      artworkUrl={podcast?.artworkUrl ?? null}
      showPodcast={showPodcast}
      isNew={isNew}
      canAdd={canAdd}
      underHeading={underHeading}
      hideDate={hideDate}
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
 * One episode in a list. Tapping it opens its show notes, and only its ring
 * plays it. Touching and holding it anywhere but on a control opens its menu,
 * which has playback, queue and download actions. The menu's own button is out
 * of sight until it has the focus, for VoiceOver and the keyboard.
 * Shows its podcast's title and artwork too when the list mixes podcasts.
 * On its podcast's own screen it has an Add button as well, a plus which puts
 * it in the podcast's Recently Added, or, once a check, takes it back out.
 */
const Row = memo(function Row({
  episode,
  state,
  download,
  adFree,
  request,
  playing,
  online,
  podcastTitle,
  artworkUrl,
  showPodcast,
  isNew,
  canAdd,
  underHeading,
  hideDate,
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
  request?: PreparedEpisodes['request']
  playing: boolean
  online: boolean
  podcastTitle: string | undefined
  artworkUrl: string | null
  showPodcast: boolean
  isNew: boolean
  canAdd: boolean
  underHeading: boolean
  hideDate: boolean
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
  const className = [
    'episode-row',
    showPodcast && 'episode-row-with-artwork',
    canAdd && 'episode-row-with-add',
    played && 'episode-row-played',
  ]
    .filter(Boolean)
    .join(' ')
  const open = () => onOpen(episode)
  const openMenu = useRef<() => void>(null)
  const hold = useLongPress(() => openMenu.current?.(), isOffControls)
  const more = (
    <EpisodeMenu
      episode={episode}
      played={played}
      adFree={adFree}
      request={request}
      unavailable={unavailable}
      download={download}
      listening={listening}
      downloads={downloads}
      onPlayFromHere={onPlayFromHere}
      onPlayOriginal={onPlayOriginal}
      onOpen={open}
      openRef={openMenu}
    />
  )
  return (
    <EpisodeCard className={className} onOpen={open} {...hold}>
      {showPodcast && <PodcastArtwork podcastId={episode.podcastId} title={podcastTitle} url={artworkUrl} />}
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
        isNew={isNew && !played && !hasStarted(state)}
        underHeading={underHeading}
        hideDate={hideDate}
        downloaded={download.status === 'downloaded'}
        more={more}
        footer={
          download.status !== 'none' && download.status !== 'downloaded' ? (
            <DownloadControl
              download={download}
              onDownload={() => downloads.download(episode)}
              onCancel={() => void downloads.remove(episode.id)}
            />
          ) : undefined
        }
        beside={canAdd && <AddButton title={episode.title} added={added} onClick={() => setAdded(episode, !added)} />}
      />
    </EpisodeCard>
  )
})

/** Whether a press here is on the row itself, or its title, which is as good as the row, and not on another control or the menu. */
const isOffControls = (target: Element) =>
  !target.closest('.more-actions-panel') && (target.closest('h2, h3, .podcast-link') !== null || !target.closest('button'))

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

/** Puts an episode in its podcast's Recently Added, or takes it back out. */
export function AddButton({ title, added, disabled, onClick }: {
  title: string
  added?: boolean
  disabled?: boolean
  onClick: () => void
}) {
  return (
    <button
      type="button"
      className="icon-button add-button"
      aria-label={`Add ${title}`}
      aria-pressed={added}
      disabled={disabled}
      onClick={onClick}
    >
      {added ? <CheckIcon size={22} /> : <PlusIcon size={22} />}
    </button>
  )
}

/**
 * The shared core of an episode's row: its podcast (when given) and date, its
 * title, which opens it, and its length or time left, with Played and Queued.
 * Under those go the offline notice and any footer. At the row's end is the
 * ring that plays it, after what the caller puts beside it.
 */
export function EpisodeRowMain({
  episode,
  adFree,
  podcastTitle,
  state,
  playing,
  unavailable,
  isNew = false,
  downloaded = false,
  underHeading = false,
  hideDate = false,
  onPlay,
  onPause,
  onOpen,
  more,
  footer,
  beside,
}: {
  episode: Episode
  adFree?: AdFree
  podcastTitle?: string
  state?: EpisodeState
  playing: boolean
  /** It can't be started, as the device is offline and it isn't downloaded. */
  unavailable: boolean
  isNew?: boolean
  downloaded?: boolean
  /** The list is under a heading of its own, which the title then comes below. */
  underHeading?: boolean
  hideDate?: boolean
  onPlay: () => void
  onPause: () => void
  onOpen: () => void
  more?: ReactNode
  footer?: ReactNode
  beside?: ReactNode
}) {
  const { amount, share } = heardOf(episode, state)
  const Heading = underHeading ? 'h3' : 'h2'
  const words = [
    state?.played && <span key="played">Played</span>,
    // The ring's name has it.
    amount !== null && <span key="amount" aria-hidden="true">{amount}</span>,
    state?.queueOrder != null && <span key="queued">Queued</span>,
  ].filter(Boolean)
  return (
    <>
      <div className="episode-row-main">
        <EpisodeMeta episode={episode} podcastTitle={podcastTitle} adFree={adFree} isNew={isNew} hideDate={hideDate} inList />
        <Heading>
          <button type="button" className="plain" onClick={onOpen}>
            {episode.title}
          </button>
        </Heading>
        {(downloaded || words.length > 0 || more) && (
          <div className="episode-line">
            <p>
              {downloaded && (
                <>
                  <CheckIcon size={13} />
                  <span className="visually-hidden">Downloaded</span>{' '}
                </>
              )}
              {words.map((word, i) => (
                <Fragment key={i}>
                  {i > 0 && <span aria-hidden="true"> · </span>}
                  {word}
                </Fragment>
              ))}
            </p>
            {more}
          </div>
        )}
        {unavailable && <UnavailableOffline />}
        {footer}
      </div>
      {beside}
      <PlayRing
        title={episode.title}
        amount={amount}
        share={share}
        playing={playing}
        disabled={unavailable && !playing}
        onClick={playing ? onPause : onPlay}
      />
    </>
  )
}

/** Whether an episode has a place to carry on from. */
const hasStarted = (state: EpisodeState | undefined): state is EpisodeState =>
  state !== undefined && !state.played && state.positionSeconds > 0

/**
 * How much there is to hear of an episode, in words: its length, or what is
 * left once started. With no known length, how far in it is, or null if it
 * isn't started. And the share heard, from 0 to 1, which is 0 unless both its
 * place and its length are known.
 */
function heardOf(episode: Episode, state: EpisodeState | undefined): { amount: string | null; share: number } {
  const duration = hasLength(episode) ? episode.durationSeconds : null
  const position = hasStarted(state) ? Math.min(state.positionSeconds, duration ?? Infinity) : null
  if (duration === null) return { amount: position === null ? null : `${formatDuration(position)} in`, share: 0 }
  if (position === null) return { amount: formatDuration(duration), share: 0 }
  return { amount: `${formatDuration(duration - position)} left`, share: position / duration }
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
 * together, then its Ad-free marker. In a list the date is a short one, which a
 * heading over it can give instead, a dot
 * marks a new episode, and the duration goes under the title instead.
 */
export function EpisodeMeta({
  episode,
  podcastTitle,
  adFree,
  isNew = false,
  inList = false,
  hideDate = false,
}: {
  episode: Episode
  podcastTitle?: string
  adFree?: AdFree
  isNew?: boolean
  inList?: boolean
  hideDate?: boolean
}) {
  const { formatDate } = useContext(LocalDates)
  const parts = [
    podcastTitle && <span key="podcast">{podcastTitle}</span>,
    episode.publishedAt && !hideDate && (
      <time key="date" dateTime={episode.publishedAt}>
        {formatDate(episode.publishedAt, inList)}
      </time>
    ),
    !inList && episode.durationSeconds !== null && <span key="duration">{formatDuration(episode.durationSeconds)}</span>,
    adFree && <AdFreeBadge key="ad-free" status={adFree} />,
  ].filter(Boolean)
  if (parts.length === 0 && !isNew) return null
  return (
    <p className="episode-meta">
      {isNew && (
        <>
          <span className="episode-new" />
          <span className="visually-hidden">New</span>{' '}
        </>
      )}
      {parts.flatMap((part, i) => (i === 0 ? [part] : [' · ', part]))}
    </p>
  )
}

const labels = {
  existing: ['Older recording on file', 'A new edit can be requested after the existing recording clears.'],
  checking: ['Checking audio…', 'Checking for a published recording.'],
  requesting: ['Requesting…', 'Checking this episode.'],
  queued: ['Ad removal queued', 'Waiting for the worker.'],
  processing: ['Processing ads…', 'Preparing the ad-free recording.'],
  failed: ['Ad removal failed', 'Retry from the episode menu.'],
  unavailable: ['Ad removal unavailable', 'Only verified public episodes can be processed.'],
  downloaded: ['Ad-free', 'Saved on this device.'],
  ready: ['Ad-free ready', 'Available online with automatic ad skipping enabled.'],
  online: ['Ad-free online', 'The current download is unchanged.'],
}

export function AdFreeBadge({ status }: { status: AdFree }) {
  const [label, hint] = labels[status]
  return (
    <span className="episode-ad-free" aria-live="polite">
      {label}<span className="visually-hidden">. {hint}</span>
    </span>
  )
}
