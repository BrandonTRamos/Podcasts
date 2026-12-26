import type { Book, BookPlaybackProblem } from '../books'
import type { PlayableEpisode, SkipSeconds } from '../services'

/**
 * Native audio (`AudioPlugin.swift`). It plays on while JavaScript is stopped
 * or its page is loaded again, so what it reports is the truth, and not what
 * JavaScript last asked of it. It stores the listener's place as it moves, and
 * each episode that finishes or is taken from the queue, as listening changes
 * (`changes.ts`). JavaScript never saves a place of its own.
 *
 * Commands are done in the order given. Each answers with the state once it
 * has been taken up, which for a seek may be before the audio has moved: the
 * position reported is then the one asked for.
 *
 * Native code moves on to the next episode by itself, and a command can be
 * given before JavaScript has heard of that. So each that is about the loaded
 * recording says which one it is for (`ForItem`), except for `pause`.
 *
 * It outlasts the app's window too. A new window's page joins it just as one
 * loaded again does, and takes the place of the page before: only that newest
 * one hears of changes, and a command from any other is refused.
 */
export interface NativeAudio {
  setAutomaticAdSkipping(options: { owner: string; enabled: boolean }): Promise<void>
  /** In-memory authorization for new grants. Owner alone revokes access. */
  configurePrepared(options: { owner: string; endpoint?: string; token?: string }): Promise<void>
  /** A surviving player can be joined only by the same listener. No owner stops and empties it. */
  bindAccount(options: Command & { owner?: string }): Promise<NativeAudioState>
  /** The native shelf resolves the opaque ID. Reopening a loaded book keeps its playback intent. */
  loadBook(options: Command & { book: Book; owner: string; speed: number }): Promise<NativeAudioState>
  /**
   * Loads the episode in place of whatever is loaded, at `position` seconds,
   * and plays it if `play`. By default an already loaded episode keeps its
   * current position when JavaScript sends an older one. Supplying `following`
   * explicitly restarts even that episode and selects a sequence in place
   * of queue advancement, including for an empty list.
   */
  load(options: Command & Copy & {
    episode: PlayableEpisode
    position: number
    play: boolean
    /** Play Original starts the publisher's stream at zero, even on the current episode. */
    publisher?: boolean
    /** A timestamp link, even when this episode just became current in the background. */
    manualSeek?: boolean
    following?: PlayableEpisode[]
    expectedSelection?: number
    /** Restore a finished sequence paused, without arming any new releases. */
    caughtUp?: boolean
  }): Promise<NativeAudioState>
  /**
   * Plays what is loaded on: from the start if it is at its end, and loaded
   * afresh, where it was, if it failed. An ordinary stream can adopt a
   * newly stored copy. Prepared streams and Play Original stay on their source.
   */
  play(options: ForItem & Copy & { publisher?: boolean }): Promise<NativeAudioState>
  /** Whatever is loaded, even if JavaScript hadn't heard that native code moved on to it: the listener wants silence. */
  pause(options: Command): Promise<NativeAudioState>
  /** May refer to the preceding recording. Only the current native token can replay it. */
  undoSkip(options: Command & { token: string }): Promise<NativeAudioState>
  /** Step buttons also send the signed listening-time delta for an edited recording. */
  seek(options: ForItem & { position: number; relativeSeconds?: number }): Promise<NativeAudioState>
  /**
   * Moves to a place that was saved on another device, unless it is playing.
   * That is no change made here, so none is stored: with the time now, it
   * would win over anything changed elsewhere since.
   */
  adopt(options: ForEpisode & { position: number }): Promise<NativeAudioState>
  /** The speed for the active kind of recording. Books and podcasts remember separate speeds. */
  setSpeed(options: Command & { speed: number }): Promise<NativeAudioState>
  /** How many seconds the lock screen's skip buttons move by. Native code skips by them without JavaScript. */
  setSkip(options: Command & SkipSeconds): Promise<NativeAudioState>
  /** Native audio effects (Voice Boost and Smart Speed) applied to this and every later episode. */
  setAudioEffects(options: Command & { voiceBoost: boolean; smartSpeed: boolean }): Promise<NativeAudioState>
  /** Stops, and forgets the recording: this one alone, or whatever is loaded if it names none. */
  stop(options: Command & Partial<ForItem>): Promise<NativeAudioState>
  /**
   * The upcoming queue, in the order it is to play, in place of the one
   * before. Native code moves on through it by itself, and stores each episode
   * that it takes. `known` has the IDs of those changes that this queue takes
   * account of. Native code leaves out of it any episode that another one still
   * stored says was taken, even by an earlier run of the app. So a queue given
   * late can't bring that back.
   *
   * To be given only once everything stored has been taken
   * (`NativeChanges.read`), or where an episode starts could be out of date.
   */
  setQueue(options: Command & { queue: NativeUpcomingEpisode[]; known: string[] }): Promise<NativeAudioState>
  /** Clears the bound listener's place for this show, even if it is not loaded. */
  clearSequence(options: Command & { owner: string; podcastId: string }): Promise<NativeAudioState>
  /** Advances once in the active sequence or manual queue. Does nothing if there is no successor. */
  next(options: ForEpisode): Promise<NativeAudioState>
  getState(): Promise<NativeAudioState>
  /**
   * Calls the listener as the state changes, and about twice a second while
   * playing, but never while the app is in the background: JavaScript is
   * stopped then, and would get them all at once on its return. Returns a
   * function that stops it.
   */
  onState(listener: (state: NativeAudioState) => void): () => void
}

export interface Command {
  /**
   * Names this command, unlike any other, whichever page gave it. Each state
   * names the last command it takes account of, so one from before a later
   * command is known to be out of date.
   */
  command: string
}

type ForItem = ForEpisode | (Command & { bookId: string })

export interface ForEpisode extends Command {
  /**
   * The episode that this is for. If another is loaded, or none, native code
   * takes the command up and answers with its state, but does nothing else.
   */
  episodeId: string
}

/** An episode in the queue that native code holds, as it would be given to `load`. */
export interface NativeUpcomingEpisode extends Copy {
  episode: PlayableEpisode
  /** Where to start it, in seconds. */
  position: number
}

/**
 * Which of an episode's files to play: its stored copy, or its stream if it
 * has none. The place in the episode is kept, but for one from another file
 * that is at or past this one's end: it is brought back a little before that
 * end, once played.
 */
export interface Copy {
  /**
   * Where the stored copy is (`NativeDownload.url`), as far as JavaScript
   * knows, or null. A change tells the player to reconsider the queue.
   * Native playback resolves the file from its active store every time.
   */
  localCopy: string | null
}

export interface NativeAudioState {
  /** Changes on a selection, advance or detachment, even with the page suspended. */
  selection: number
  /** The last command taken up. Missing before the first. */
  command?: string
  /** Missing when nothing is loaded. */
  loaded?: NativeLoaded
  /**
   * How many episodes native code has stored as finished, or as taken from the
   * queue, since the app started. When this changes, there is a new one to take
   * (`NativeChanges.read`).
   */
  finishedOrTaken: number
  /** New book saves since launch, including a seek while paused. */
  bookChanges: number
  /** A requested position can be reported before a seek lands. Reread only on confirmation. */
  sequenceSeeks: number
  /** How many episodes are in the queue that native code holds, whichever page gave it. */
  queued: number
}

export type NativeLoaded = (
  | { episode: PlayableEpisode; book?: undefined }
  | { book: Book; episode?: undefined }
) & {
  /**
   * `waiting` is told to play, with no sound yet or none just now: loading,
   * or waiting for the network. `failed` has given up on the file.
   */
  status: 'paused' | 'waiting' | 'playing' | 'failed'
  /** Source seconds, including removed breaks. Stays put, to the digit, while paused. */
  position: number
  /** Duration on the same source clock. Missing until known. */
  duration?: number
  bookFinished?: boolean
  /** Absent during ordinary playback, null on the last episode in a sequence. */
  sequenceNext?: string | null
  /** After a clear, only an explicit new selection can resume queue advancement. */
  stopsAfterCurrent?: boolean
  caughtUp?: boolean
  offerPublisher?: boolean
  undoSkip?: string
  bookProblem?: BookPlaybackProblem
  /** The latest failure's domain and code, which hold no address. Missing if there was none. */
  error?: string
  /**
   * Ordered chapters from native playback. For books, the catalog takes
   * precedence over embedded markers. Episodes report embedded markers only
   * (at most 100, titles up to 200 characters), read again for a stored copy.
   * Missing until at least two distinct starts are available.
   */
  chapters?: NativeChapter[]
}

/** A chapter in recorded time. */
export interface NativeChapter {
  /** Seconds from the start. */
  start: number
  title: string
}
