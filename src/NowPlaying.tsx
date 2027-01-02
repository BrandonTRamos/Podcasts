import { type CSSProperties, type RefObject, useRef, useState, useSyncExternalStore } from 'react'
import { AudioOutput } from './AudioOutput'
import { BookDetails } from './Audiobooks'
import { Backdrop, BookBackdrop } from './Backdrop'
import { BookCover } from './BookCover'
import { shortTitle } from './books'
import type { Books } from './useBooks'
import { Dialog, DialogActions } from './Dialog'
import { ChapterListDialog } from './ChapterList'
import { useChapters } from './chapterSources'
import { chapterIndexAt, nextChapterStart, previousChapterStart } from './chapters'
import { pictureAddress } from './webAddresses'
import { formatClock } from './format'
import { HeardLine } from './HeardLine'
import { MiniLine } from './MiniLine'
import { TimeLeft } from './TimeLeft'
import { ChevronDownIcon, ChevronLeftIcon, ChevronRightIcon, InfoIcon, NextIcon, OrderIcon, PauseIcon, PlayIcon, QueueIcon, SkipBackIcon, SkipForwardIcon } from './Icons'
import { Artwork, PodcastArtwork } from './ScreenHeader'
import { SeekSegments } from './SeekSegments'
import { useLongPress } from './longPress'
import { AnimatedOverlay, Collapsible } from './MotionViews'
import { useRetainedPresence } from './motion'
import { MAX_SPEED, MIN_SPEED, SKIP_CHOICES, SPEED_STEP } from './playerSettings'
import type { Chapter, DataApi, LoadedState, Player, Services, SkipDirection } from './services'
import type { Theme } from './theme'

/** Stays at the foot of every screen but now playing while a recording is loaded. */
export function MiniPlayer({
  state,
  player,
  position,
  onOpen,
  shelf,
}: {
  state: LoadedState
  player: Player
  position: () => number
  onOpen: () => void
  shelf: Books
}) {
  const { episode, book } = state
  const chapter = useSyncExternalStore(player.subscribe, () =>
    book ? state.embeddedChapters[chapterIndexAt(state.embeddedChapters, position())]?.title : undefined,
  )
  const author = book ? book.author : episode.podcastTitle
  const mode = state.mode.kind === 'sequence' ? (state.mode.caughtUp ? 'Caught up' : 'Playing in order') : null
  return (
    <section className="mini-player" aria-label="Mini player">
      {episode && <PodcastArtwork podcastId={episode.podcastId} title={episode.podcastTitle} url={episode.artworkUrl} size="mini" />}
      <button type="button" className="mini-player-open" onClick={onOpen} aria-description="Opens now playing">
        {book && (
          <BookCover key={book.id} book={book} covers={shelf.covers} size="mini" />
        )}
        <span className="mini-player-text">
          <span className="mini-player-title">{book ? shortTitle(book) : episode.title}</span>
          {state.duration ? (
            <MiniLine source={chapter ? `${chapter} · ${author}` : author} mode={mode}>
              <TimeLeft player={player} position={position} duration={state.duration} />
            </MiniLine>
          ) : mode ? (
            <span className="mini-player-podcast mini-sequence">
              {author && <><span>{author}</span><span> · </span></>}
              <span className="mini-mode">{mode}</span>
            </span>
          ) : (chapter || author) && (
            <span className="mini-player-podcast">{chapter && `${chapter} · `}{author}</span>
          )}
        </span>
      </button>
      {state.failed ? (
        book || state.offerPublisher || state.mode.kind === 'sequence' ? (
          <button type="button" onClick={onOpen}>
            View error
          </button>
        ) : (
          <FailedMessage />
        )
      ) : (
        <>
          <PlayPauseButton state={state} player={player} iconSize={24} />
          <button type="button" className="mini-skip" onClick={player.skipForward} aria-label={`Skip forward ${state.skip.forward} seconds`}>
            <SkipForwardIcon size={28} seconds={state.skip.forward} />
          </button>
        </>
      )}
      {!!state.duration && <HeardLine player={player} position={position} duration={state.duration} />}
    </section>
  )
}

/** The focused view of what is playing, with the full set of controls. */
export function NowPlayingScreen({
  shelf,
  placeAudioOutput,
  theme,
  data,
  state,
  position,
  player,
  online,
  onClose,
  onOpenShowNotes,
  onOpenQueue,
  preview,
}: {
  shelf: Books
  placeAudioOutput: Services['placeAudioOutput']
  theme: Theme
  /** Where the episode's chapters come from: its published chapters and its show notes. */
  data: Pick<DataApi, 'getShowNotes' | 'getPublishedChapters'>
  state: LoadedState
  position: () => number
  player: Player
  /** Offline, a chapter's picture can't load, so the podcast's artwork shows in its place. */
  online: boolean
  onClose: () => void
  /** Opens the screen of the episode playing, with its show notes. */
  onOpenShowNotes: () => void
  onOpenQueue: () => void
  /** Present for a preview episode: uses in-memory show notes for chapters and skips backend lookups. */
  preview?: { showNotes: string | null }
}) {
  const { episode, book, duration, failed } = state
  const [details, showDetails] = useState(false)
  const author = book ? book.author : episode.podcastTitle
  // The slider stays out of the way until the speed shown is tapped.
  const [speedOpen, setSpeedOpen] = useState(false)
  // Holding a skip button asks how far it should skip.
  const [choosingSkip, setChoosingSkip] = useState<SkipDirection | null>(null)
  const holdBack = useLongPress(() => setChoosingSkip('back'))
  const holdForward = useLongPress(() => setChoosingSkip('forward'))
  const { chapters, finding } = useChapters(data, episode?.id, duration, state.embeddedChapters, preview)
  const chapter = useSyncExternalStore(player.subscribe, () => chapterIndexAt(chapters, position()))
  const chapterPicture = useChapterPicture(chapters[chapter], online)
  // The chapter's title opens the list of chapters, and has focus back once it closes.
  const [chapterListOpen, setChapterListOpen] = useState(false)
  const chapterListButton = useRef<HTMLButtonElement>(null)
  const closeChapterList = () => {
    setChapterListOpen(false)
    chapterListButton.current?.focus()
  }
  const audioEffects = [
    {
      id: 'voice-boost-hint',
      name: 'Voice Boost',
      hint: 'Clearer, steadier voices',
      enabled: state.voiceBoost,
      onChange: player.setVoiceBoost,
    },
    {
      id: 'smart-speed-hint',
      name: 'Smart Speed',
      hint: 'Shortens silences automatically',
      enabled: state.smartSpeed,
      onChange: player.setSmartSpeed,
    },
  ]
  const chapterListPresence = useRetainedPresence(chapterListOpen && chapters.length > 0 ? true : null, 220)
  const skipPresence = useRetainedPresence(choosingSkip, 220)
  const activeEffects = audioEffects.filter((effect) => effect.enabled).map((effect) => effect.name)
  const hasActiveEffects = activeEffects.length > 0
  return (
    <main className="now-playing" data-loading={finding || undefined}>
      {book ? (
        <BookBackdrop book={book} covers={shelf.covers} />
      ) : (
        <Backdrop url={chapterPicture.url ?? episode.artworkUrl} referrerPolicy={chapterPicture.url ? 'no-referrer' : undefined} />
      )}
      <nav>
        <button
          type="button"
          className="icon-button"
          onClick={onClose}
          aria-label="Close now playing"
        >
          <ChevronDownIcon size={26} />
        </button>
        <AudioOutput place={placeAudioOutput} theme={theme} />
      </nav>
      {book && details && <BookDetails shelf={shelf} recording={book} close={() => showDetails(false)} />}
      <header className="now-playing-header">
        <div className="now-playing-cover">
          {book ? (
            <BookCover key={book.id} book={book} covers={shelf.covers} size="hero" />
          ) : (
            <PodcastArtwork podcastId={episode.podcastId} title={episode.podcastTitle} url={episode.artworkUrl}>
              <Cover chapterPicture={chapterPicture} artworkUrl={episode.artworkUrl} />
            </PodcastArtwork>
          )}
        </div>
        <div className="now-playing-titles">
          <h1>{book ? shortTitle(book) : episode.title}</h1>
          {author && <p className="podcast-author">{author}</p>}
        </div>
      </header>
      <div className="now-playing-deck">
        {failed && (state.offerPublisher || state.mode.kind === 'sequence') ? (
          <PlaybackError next={state.mode.next ?? null} position={state.position} online={online}
            player={player} offerPublisher={state.offerPublisher} />
        ) : (
          <>
            <Seek
              player={player}
              state={state}
              position={position}
              chapters={chapters}
              listButton={chapterListButton}
              onOpenList={() => setChapterListOpen(true)}
            />
            <div className="transport">
              <button
                type="button"
                className="icon-button"
                {...holdBack}
                onClick={player.skipBack}
                disabled={failed}
                aria-label={`Skip back ${state.skip.back} seconds`}
                aria-description="Hold to change how far it skips"
              >
                <SkipBackIcon size={38} seconds={state.skip.back} />
              </button>
              <PlayPauseButton state={state} player={player} iconSize={34} />
              <button
                type="button"
                className="icon-button"
                {...holdForward}
                onClick={player.skipForward}
                disabled={failed}
                aria-label={`Skip forward ${state.skip.forward} seconds`}
                aria-description="Hold to change how far it skips"
              >
                <SkipForwardIcon size={38} seconds={state.skip.forward} />
              </button>
            </div>
            {failed && (book ? <BookError state={state} player={player} shelf={shelf} /> : <FailedMessage />)}
            {state.mode.kind === 'sequence' && (
              <div className="playing-in-order">
                <OrderIcon size={24} />
                <div>
                  <strong>{state.mode.caughtUp ? 'Caught up' : 'Playing in order'}</strong>
                  <span>{state.mode.caughtUp ? 'You’ve finished the latest episode.'
                    : state.mode.next === null ? 'Last available episode' : 'Next · ' + state.mode.next}</span>
                </div>
                {state.mode.next !== null && (
                  <button type="button" className="icon-button" aria-label="Next episode" onClick={player.skipToNext}>
                    <NextIcon />
                  </button>
                )}
              </div>
            )}
          </>
        )}
      </div>
      <div className="now-playing-foot">
        <Collapsible open={speedOpen} id="speed-controls" className="speed-drawer">
          <div className="speed-controls">
            <div className="speed-slider-row">
              <input
                type="range"
                className="seek-bar speed-bar"
                style={rangeProgress(state.speed, MIN_SPEED, MAX_SPEED)}
                aria-label="Playback speed"
                aria-valuetext={formatSpeed(state.speed)}
                min={MIN_SPEED}
                max={MAX_SPEED}
                step={SPEED_STEP}
                value={state.speed}
                onChange={(e) => player.setSpeed(Number(e.target.value))}
              />
              <button
                type="button"
                className="speed-reset"
                onClick={() => player.setSpeed(1)}
                disabled={state.speed === 1}
                aria-label="Reset to normal speed"
              >
                1×
              </button>
            </div>
            {episode && (
              <div className="speed-effects">
                {audioEffects.map((effect) => (
                  <label key={effect.id} className="speed-effect">
                    <span className="speed-effect-copy">
                      <span className="speed-effect-name">{effect.name}</span>
                      <span id={effect.id} className="speed-effect-hint">
                        {effect.hint}
                      </span>
                    </span>
                    <input
                      type="checkbox"
                      role="switch"
                      className="switch"
                      aria-label={effect.name}
                      aria-describedby={effect.id}
                      checked={effect.enabled}
                      onChange={(e) => effect.onChange(e.target.checked)}
                    />
                  </label>
                ))}
              </div>
            )}
          </div>
        </Collapsible>
        <div className="now-playing-foot-row">
          <button
            type="button"
            className={hasActiveEffects ? 'speed-effects-active' : undefined}
            onClick={() => setSpeedOpen((open) => !open)}
            aria-expanded={speedOpen}
            aria-controls="speed-controls"
            aria-label={`Speed ${formatSpeed(state.speed)}${hasActiveEffects ? `, ${activeEffects.join(' and ')} on` : ''}. ${speedOpen ? 'Hide' : 'Change'} speed`}
          >
            <span className="speed-value">{formatSpeed(state.speed)}</span>
            <span>Speed</span>
          </button>
          <button type="button" onClick={book ? () => showDetails(true) : onOpenShowNotes}>
            <InfoIcon size={24} />
            {book ? 'Book details' : 'Show notes'}
          </button>
          {episode && (
            <button type="button" onClick={onOpenQueue}>
              <QueueIcon size={24} />
              Queue
            </button>
          )}
        </div>
      </div>
      {chapterListPresence && (
        <AnimatedOverlay phase={chapterListPresence.phase} className="modal-overlay">
          <ChapterListDialog
            exactLengths={!!book}
            chapters={chapters}
            duration={duration}
            playing={chapter}
            disabled={failed}
            onChoose={(chapter) => {
              player.seekTo(chapter.start)
              closeChapterList()
            }}
            onClose={closeChapterList}
          />
        </AnimatedOverlay>
      )}
      {skipPresence && (
        <AnimatedOverlay phase={skipPresence.phase} className="modal-overlay">
          <SkipDialog
            direction={skipPresence.value}
            seconds={state.skip[skipPresence.value]}
            onChoose={(seconds) => {
              player.setSkip(skipPresence.value, seconds)
              setChoosingSkip(null)
            }}
            onClose={() => setChoosingSkip(null)}
          />
        </AnimatedOverlay>
      )}
    </main>
  )
}

/**
 * The playing chapter's picture, or null when there is none to show: the
 * chapter has no picture, it fails to load, or the device is offline.
 */
function useChapterPicture(chapter: Chapter | undefined, online: boolean): { url: string | null; onFailed: () => void } {
  const picture = pictureAddress(chapter?.picture)
  // Pictures that failed to load this time on the screen, so returning to their chapter doesn't try them again.
  const [failed, setFailed] = useState<ReadonlySet<string>>(() => new Set())
  return {
    url: picture && online && !failed.has(picture) ? picture : null,
    onFailed: () => picture && setFailed((before) => new Set(before).add(picture)),
  }
}

/**
 * The playing chapter's picture, or the podcast's artwork when there is none
 * to show. Only now playing shows chapter pictures; the mini player and the OS
 * media controls keep the podcast's.
 */
function Cover({ chapterPicture: { url, onFailed }, artworkUrl }: {
  chapterPicture: ReturnType<typeof useChapterPicture>
  artworkUrl: string | null
}) {
  if (!url) return <Artwork url={artworkUrl} size="hero" />
  return (
    <img
      // A new element for each picture, so one still loading never shows the chapter before's.
      key={url}
      className="artwork artwork-hero"
      src={url}
      alt=""
      referrerPolicy="no-referrer"
      onError={onFailed}
    />
  )
}

/** An audiobook's bar covers only the chapter playing, so it isn't split. */
const NO_CHAPTERS: Chapter[] = []

function Seek({ player, state, position: readPosition, chapters, onOpenList, listButton }: {
  player: Player
  state: LoadedState
  position: () => number
  chapters: Chapter[]
  onOpenList: () => void
  listButton: RefObject<HTMLButtonElement | null>
}) {
  const { book, duration, failed } = state
  const position = useSyncExternalStore(player.subscribe, readPosition)
  const index = book ? chapterIndexAt(chapters, position) : -1
  const start = chapters[index]?.start ?? 0
  const end = index < 0 ? duration : chapters[index + 1]?.start ?? duration
  const span = end === null ? null : end - start
  const offset = Math.min(position - start, span ?? position)
  const elapsed = formatClock(offset)
  const length = span === null ? null : formatClock(span)
  // Set while a finger is on the bar, as iOS doesn't count that as `:active`.
  const [touched, setTouched] = useState(false)
  return (
    <div className="seek">
      {chapters.length > 0 && (
        <ChapterSteps
          chapters={chapters}
          book={!!book}
          position={position}
          disabled={failed}
          onSeek={player.seekTo}
          onOpenList={onOpenList}
          listButton={listButton}
        />
      )}
      <div className="seek-track">
        <SeekSegments chapters={book ? NO_CHAPTERS : chapters} length={span} at={offset} />
        <input
          type="range"
          className="seek-bar"
          data-touched={touched || undefined}
          onTouchStart={() => setTouched(true)}
          onTouchEnd={() => setTouched(false)}
          onTouchCancel={() => setTouched(false)}
          aria-label="Seek"
          aria-valuetext={`${elapsed} of ${length ?? 'unknown length'}`}
          min={0}
          max={span ?? 0}
          step={book ? 'any' : 1}
          value={offset}
          disabled={failed || duration === null}
          onChange={(e) => player.seekTo(start + Number(e.target.value))}
        />
      </div>
      <p className="seek-times">
        <span>{elapsed}</span>
        <span>{index >= 0 && end !== null ? `${formatClock(end - position)} left in chapter` : length ?? '--:--'}</span>
      </p>
      {book && duration !== null && duration > 0 && (
        <p className="book-progress">
          {Math.min(100, Math.floor((position * 100) / duration))}% · {formatClock(duration - position)} left in book
        </p>
      )}
    </div>
  )
}

/**
 * The chapter playing, which opens the list of chapters, and buttons to the
 * one before and the one after. Back returns to the start of this chapter,
 * unless only just into it.
 */
function ChapterSteps({ chapters, book, position, disabled, onSeek, onOpenList, listButton }: {
  chapters: Chapter[]
  book: boolean
  position: number
  disabled: boolean
  onSeek: (seconds: number) => void
  onOpenList: () => void
  /** The chapter's title, which opens the list. */
  listButton: RefObject<HTMLButtonElement | null>
}) {
  const index = chapterIndexAt(chapters, position)
  const beforeFirst = book && index === 0 && chapters[0].start > 0
  const previous = previousChapterStart(chapters, position, index) ?? (beforeFirst ? 0 : null)
  const next = nextChapterStart(chapters, position, index)
  return (
    <div className="chapter">
      <button type="button" ref={listButton} className="plain chapter-title" onClick={onOpenList}>
        {index < 0 ? (
          `${chapters.length} chapters`
        ) : book && chapters[index].title === `Chapter ${index + 1}` ? (
          <>
            {chapters[index].title}{' '}
            <span className="visually-hidden">of {chapters.length}</span>
          </>
        ) : (
          <>
            <span className="visually-hidden">
              Chapter {index + 1} of {chapters.length}:
            </span>{' '}
            {chapters[index].title}
          </>
        )}
        <span className="visually-hidden">. Show all chapters</span>
      </button>
      {/* The title's name already gives it. */}
      {index >= 0 && <span className="chapter-place" aria-hidden="true">{`${index + 1} of ${chapters.length}`}</span>}
      <button
        type="button"
        className="chapter-step"
        aria-label="Previous chapter"
        disabled={disabled || previous === null}
        onClick={() => previous !== null && onSeek(previous)}
      >
        <ChevronLeftIcon size={20} />
      </button>
      <button
        type="button"
        className="chapter-step"
        aria-label="Next chapter"
        disabled={disabled || next === null}
        onClick={() => next !== null && onSeek(next)}
      >
        <ChevronRightIcon size={20} />
      </button>
    </div>
  )
}

/** Where the thumb's centre sits along a range input, so WebKit draws the elapsed fill up to it. */
function rangeProgress(value: number, min: number, max: number): CSSProperties {
  if (max <= min) return { '--progress': '0%' } as CSSProperties
  const ratio = Math.min(1, Math.max(0, (value - min) / (max - min)))
  return { '--progress': `calc(0.5rem + (100% - 1rem) * ${ratio})` } as CSSProperties
}

/**
 * Asks how many seconds a skip button should move by, over the screen. Picking
 * one closes it; so do Cancel, Escape and a tap outside it.
 */
function SkipDialog({
  direction,
  seconds,
  onChoose,
  onClose,
}: {
  direction: SkipDirection
  /** What it skips by now. */
  seconds: number
  onChoose: (seconds: number) => void
  onClose: () => void
}) {
  const title = direction === 'back' ? 'Skip back by' : 'Skip forward by'
  return (
    <Dialog id="skip-dialog-title" title={title} onClose={onClose}>
      <div className="skip-choices" role="group" aria-label={title}>
        {SKIP_CHOICES.map((choice) => (
          <button
            key={choice}
            type="button"
            aria-pressed={choice === seconds}
            aria-label={`${choice} seconds`}
            onClick={() => onChoose(choice)}
          >
            {choice}s
          </button>
        ))}
      </div>
      <DialogActions onClose={onClose} />
    </Dialog>
  )
}

/** Two decimals always, so the readout keeps its width as the slider moves: 1.00×, 1.05×. */
function formatSpeed(speed: number) {
  return `${speed.toFixed(2)}×`
}

function BookError({ state, player, shelf }: { state: LoadedState; player: Player; shelf: Books }) {
  const expired = state.bookProblem === 'expired'
  async function reconnect() {
    const result = await shelf.connect()
    if (!result || result.problem || player.getState().book?.id !== state.book?.id) return
    if (result.books.some((book) => book.id === state.book?.id)) player.resume()
    else player.stop()
  }
  if (state.bookProblem === 'unsupported') {
    return (
      <p role="alert" className="player-error">
        Unsupported recording. Choose another edition or refresh the library.
      </p>
    )
  }
  return (
    <div role="alert" className="player-error">
      {expired ? 'Your Audiobookshelf session expired.' : 'This audiobook is unavailable.'}{' '}
      <button type="button" disabled={shelf.busy} onClick={expired ? reconnect : player.resume}>
        {expired ? 'Reconnect Audiobookshelf' : 'Retry'}
      </button>
    </div>
  )
}

function PlaybackError({ next, position, online, player, offerPublisher }: {
  offerPublisher?: boolean
  next: string | null
  position: number
  online: boolean
  player: Player
}) {
  return (
    <section className="sequence-error">
      <div role="alert">
        <h2>{online ? 'Couldn’t play this episode' : 'Episode unavailable offline'}</h2>
        <p>
          Your place is saved{position > 0 && ' at ' + formatClock(position)}. {online ? 'Try again' : 'Try again when you’re online'}
          {next !== null && ' or skip to ' + next}.
        </p>
        {offerPublisher && <p>The publisher’s recording may differ. It will start at the beginning.</p>}
      </div>
      <div className="sequence-actions">
        {offerPublisher && <button type="button" onClick={player.playPublisher}>Play publisher version from start</button>}
        <button type="button" className="primary" onClick={player.resume}>Retry</button>
        {next !== null && <button type="button" onClick={player.skipToNext}>Skip episode</button>}
      </div>
    </section>
  )
}

function FailedMessage() {
  return (
    <p role="alert" className="player-error">
      Couldn’t load this episode from the publisher. Try again later, or play something else.
    </p>
  )
}

/**
 * Pause while playing, Play otherwise. While the episode loads, it is still
 * Pause, ringed by a spinner, and a status says so to assistive technology.
 */
function PlayPauseButton({ state, player, iconSize }: { state: LoadedState; player: Player; iconSize: number }) {
  const loading = state.playing && state.loading
  return (
    <>
      {state.playing ? (
        <button
          type="button"
          className={loading ? 'play-pause loading' : 'play-pause'}
          onClick={player.pause}
          aria-label="Pause"
          aria-busy={loading}
        >
          <PauseIcon size={iconSize} />
        </button>
      ) : (
        <button
          type="button"
          className="play-pause"
          onClick={player.resume}
          disabled={state.failed}
          aria-label={state.bookFinished ? 'Replay' : 'Play'}
        >
          <PlayIcon size={iconSize} />
        </button>
      )}
      <span role="status" className="visually-hidden">
        {loading ? 'Loading' : ''}
      </span>
    </>
  )
}
