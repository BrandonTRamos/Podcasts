import { type CSSProperties, type RefObject, useEffect, useRef, useState } from 'react'
import { ChapterListDialog } from './ChapterList'
import { useChapters } from './chapterSources'
import { chapterIndexAt, nextChapterStart, previousChapterStart } from './chapters'
import { pictureAddress } from './webAddresses'
import { formatClock } from './format'
import { ChevronDownIcon, ChevronLeftIcon, ChevronRightIcon, InfoIcon, PauseIcon, PlayIcon, QueueIcon, SkipBackIcon, SkipForwardIcon } from './Icons'
import { Artwork } from './LibraryScreen'
import { useLongPress } from './longPress'
import { MAX_SPEED, MIN_SPEED, SKIP_CHOICES, SPEED_STEP } from './playerSettings'
import type { Chapter, DataApi, LoadedState, Player, SkipDirection } from './services'

/** Stays at the foot of every screen but now playing while an episode is loaded. */
export function MiniPlayer({ state, player, onOpen }: { state: LoadedState; player: Player; onOpen: () => void }) {
  return (
    <section className="mini-player" aria-label="Mini player">
      <button type="button" className="mini-player-open" onClick={onOpen} aria-description="Opens now playing">
        <Artwork url={state.episode.artworkUrl} size="mini" />
        <span className="mini-player-text">
          <span className="mini-player-title">{state.episode.title}</span>
          {state.episode.podcastTitle && <span className="mini-player-podcast">{state.episode.podcastTitle}</span>}
        </span>
      </button>
      {state.failed ? <FailedMessage /> : <PlayPauseButton state={state} player={player} iconSize={24} />}
    </section>
  )
}

/** The focused view of what is playing, with the full set of controls. */
export function NowPlayingScreen({
  data,
  state,
  player,
  online,
  onClose,
  onOpenShowNotes,
  onOpenQueue,
  preview,
}: {
  /** Where the episode's chapters come from: its published chapters and its show notes. */
  data: Pick<DataApi, 'getShowNotes' | 'getPublishedChapters'>
  state: LoadedState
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
  const { episode, position, duration, failed } = state
  // The slider stays out of the way until the speed shown is tapped.
  const [speedOpen, setSpeedOpen] = useState(false)
  // Holding a skip button asks how far it should skip.
  const [choosingSkip, setChoosingSkip] = useState<SkipDirection | null>(null)
  const holdBack = useLongPress(() => setChoosingSkip('back'))
  const holdForward = useLongPress(() => setChoosingSkip('forward'))
  const chapters = useChapters(data, episode.id, duration, state.embeddedChapters, preview)
  // The chapter's title opens the list of chapters, and has focus back once it closes.
  const [chapterListOpen, setChapterListOpen] = useState(false)
  const chapterListButton = useRef<HTMLButtonElement>(null)
  const closeChapterList = () => {
    setChapterListOpen(false)
    chapterListButton.current?.focus()
  }
  return (
    <main className="now-playing">
      <nav>
        <button type="button" className="icon-button" onClick={onClose} aria-label="Close now playing">
          <ChevronDownIcon size={26} />
        </button>
        <button type="button" className="icon-button" onClick={onOpenShowNotes} aria-label="Show notes">
          <InfoIcon size={26} />
        </button>
      </nav>
      <header className="now-playing-header tray">
        <div className="now-playing-cover">
          <Cover chapter={chapters[chapterIndexAt(chapters, position)]} artworkUrl={episode.artworkUrl} online={online} />
        </div>
        <div className="now-playing-titles">
          {episode.podcastTitle && <p className="podcast-author">{episode.podcastTitle}</p>}
          <h1>{episode.title}</h1>
        </div>
      </header>
      {failed && <FailedMessage />}
      <div className="seek tray">
        {chapters.length > 0 && (
          <ChapterSteps
            chapters={chapters}
            position={position}
            disabled={failed}
            onSeek={player.seekTo}
            onOpenList={() => setChapterListOpen(true)}
            listButton={chapterListButton}
          />
        )}
        <input
          type="range"
          className="seek-bar"
          style={chapterMarks(chapters, duration)}
          aria-label="Seek"
          aria-valuetext={`${formatClock(position)} of ${duration === null ? 'unknown length' : formatClock(duration)}`}
          min={0}
          max={duration ?? 0}
          step={1}
          value={Math.min(position, duration ?? 0)}
          disabled={failed || duration === null}
          onChange={(e) => player.seekTo(Number(e.target.value))}
        />
        <p className="seek-times">
          <span>{formatClock(position)}</span>
          <span>{duration === null ? '--:--' : formatClock(duration)}</span>
        </p>
      </div>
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
          <SkipBackIcon size={34} seconds={state.skip.back} />
        </button>
        <PlayPauseButton state={state} player={player} iconSize={32} />
        <button
          type="button"
          className="icon-button"
          {...holdForward}
          onClick={player.skipForward}
          disabled={failed}
          aria-label={`Skip forward ${state.skip.forward} seconds`}
          aria-description="Hold to change how far it skips"
        >
          <SkipForwardIcon size={34} seconds={state.skip.forward} />
        </button>
      </div>
      {chapterListOpen && chapters.length > 0 && (
        <ChapterListDialog
          chapters={chapters}
          duration={duration}
          position={position}
          disabled={failed}
          onChoose={(chapter) => {
            player.seekTo(chapter.start)
            closeChapterList()
          }}
          onClose={closeChapterList}
        />
      )}
      {choosingSkip && (
        <SkipDialog
          direction={choosingSkip}
          seconds={state.skip[choosingSkip]}
          onChoose={(seconds) => {
            player.setSkip(choosingSkip, seconds)
            setChoosingSkip(null)
          }}
          onClose={() => setChoosingSkip(null)}
        />
      )}
      <div className="now-playing-extras">
        <div className={speedOpen ? 'speed speed-open' : 'speed'}>
          {(() => {
            const activeEffects = [state.voiceBoost && 'Voice Boost', state.smartSpeed && 'Smart Speed'].filter(
              (name): name is string => Boolean(name),
            )
            const hasActiveEffects = activeEffects.length > 0
            return (
              <button
                type="button"
                className={hasActiveEffects ? 'speed-value speed-effects-active' : 'speed-value'}
                onClick={() => setSpeedOpen((open) => !open)}
                aria-expanded={speedOpen}
                aria-controls="speed-controls"
                aria-label={`Speed ${formatSpeed(state.speed)}${hasActiveEffects ? `, ${activeEffects.join(' and ')} on` : ''}. ${speedOpen ? 'Hide' : 'Change'} speed`}
              >
                {formatSpeed(state.speed)}
              </button>
            )
          })()}
          {speedOpen && (
            <div id="speed-controls" className="speed-controls">
              <div className="speed-slider-row">
                <input
                  type="range"
                  className="seek-bar speed-bar"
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
              <div className="speed-effects">
                <label className="speed-effect">
                  <span className="speed-effect-copy">
                    <span className="speed-effect-name">Voice Boost</span>
                    <span id="voice-boost-hint" className="speed-effect-hint">
                      Clearer, steadier voices
                    </span>
                  </span>
                  <input
                    type="checkbox"
                    role="switch"
                    className="switch"
                    aria-label="Voice Boost"
                    aria-describedby="voice-boost-hint"
                    checked={state.voiceBoost}
                    onChange={(e) => player.setVoiceBoost(e.target.checked)}
                  />
                </label>
                <label className="speed-effect">
                  <span className="speed-effect-copy">
                    <span className="speed-effect-name">Smart Speed</span>
                    <span id="smart-speed-hint" className="speed-effect-hint">
                      Shortens silences automatically
                    </span>
                  </span>
                  <input
                    type="checkbox"
                    role="switch"
                    className="switch"
                    aria-label="Smart Speed"
                    aria-describedby="smart-speed-hint"
                    checked={state.smartSpeed}
                    onChange={(e) => player.setSmartSpeed(e.target.checked)}
                  />
                </label>
              </div>
            </div>
          )}
        </div>
        <button type="button" onClick={onOpenQueue}>
          <QueueIcon size={18} />
          Queue
        </button>
      </div>
    </main>
  )
}

/**
 * The playing chapter's picture, or the podcast's artwork when there is none
 * to show: the chapter has no picture, it fails to load, or the device is
 * offline. Only now playing shows chapter pictures; the mini player and the OS
 * media controls keep the podcast's.
 */
function Cover({ chapter, artworkUrl, online }: { chapter: Chapter | undefined; artworkUrl: string | null; online: boolean }) {
  const picture = pictureAddress(chapter?.picture)
  // Pictures that failed to load this time on the screen, so returning to their chapter doesn't try them again.
  const [failed, setFailed] = useState<ReadonlySet<string>>(new Set())
  if (!picture || !online || failed.has(picture)) return <Artwork url={artworkUrl} size="hero" />
  return (
    <img
      // A new element for each picture, so one still loading never shows the chapter before's.
      key={picture}
      className="artwork artwork-hero"
      src={picture}
      alt=""
      referrerPolicy="no-referrer"
      onError={() => setFailed((before) => new Set(before).add(picture))}
    />
  )
}

/**
 * The chapter playing, which opens the list of chapters, and buttons to the
 * one before and the one after. Back returns to the start of this chapter,
 * unless only just into it.
 */
function ChapterSteps({ chapters, position, disabled, onSeek, onOpenList, listButton }: {
  chapters: Chapter[]
  position: number
  disabled: boolean
  onSeek: (seconds: number) => void
  onOpenList: () => void
  /** The chapter's title, which opens the list. */
  listButton: RefObject<HTMLButtonElement | null>
}) {
  const index = chapterIndexAt(chapters, position)
  const previous = previousChapterStart(chapters, position)
  const next = nextChapterStart(chapters, position)
  return (
    <div className="chapter">
      <button type="button" ref={listButton} className="plain chapter-title" onClick={onOpenList}>
        {index < 0 ? (
          `${chapters.length} chapters`
        ) : (
          <>
            <span className="chapter-number" aria-hidden="true">
              Ch {index + 1} / {chapters.length}
            </span>
            <span className="visually-hidden">
              Chapter {index + 1} of {chapters.length}:
            </span>{' '}
            <span aria-hidden="true"> · </span>
            {chapters[index].title}
          </>
        )}
        <span className="visually-hidden">. Show all chapters</span>
      </button>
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

/**
 * A notch in the seek bar's track where each chapter after the first starts,
 * under where the thumb's centre sits at that time. Drawn as gradients the
 * track's own CSS layers over its colour.
 */
function chapterMarks(chapters: Chapter[], duration: number | null): CSSProperties | undefined {
  if (!duration || chapters.length === 0) return undefined
  const marks = chapters
    .filter((chapter) => chapter.start > 0)
    .map((chapter) => {
      const at = `(0.5rem + (100% - 1rem) * ${chapter.start / duration})`
      return `linear-gradient(to right, transparent calc(${at} - 1px), var(--mark) 0 calc(${at} + 1px), transparent 0)`
    })
  return marks.length > 0 ? ({ '--chapter-marks': marks.join(', ') } as CSSProperties) : undefined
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
  useEffect(() => {
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', closeOnEscape)
    return () => document.removeEventListener('keydown', closeOnEscape)
  }, [onClose])

  const title = direction === 'back' ? 'Skip back by' : 'Skip forward by'
  return (
    <div className="dialog-backdrop" onClick={(event) => event.target === event.currentTarget && onClose()}>
      <section className="dialog" role="dialog" aria-modal="true" aria-labelledby="skip-dialog-title">
        <h2 id="skip-dialog-title">{title}</h2>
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
        <div className="dialog-actions">
          <button type="button" onClick={onClose}>
            Cancel
          </button>
        </div>
      </section>
    </div>
  )
}

/** Two decimals always, so the readout keeps its width as the slider moves: 1.00×, 1.05×. */
function formatSpeed(speed: number) {
  return `${speed.toFixed(2)}×`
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
        <button type="button" className="play-pause" onClick={player.resume} disabled={state.failed} aria-label="Play">
          <PlayIcon size={iconSize} />
        </button>
      )}
      <span role="status" className="visually-hidden">
        {loading ? 'Loading' : ''}
      </span>
    </>
  )
}
