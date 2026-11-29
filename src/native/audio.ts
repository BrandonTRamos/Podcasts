import type { PlayableEpisode, SkipSeconds } from '../services'

/**
 * Native audio (`AudioPlugin.swift`). It plays on while JavaScript is stopped
 * or its page is loaded again, so what it reports is the truth, and not what
 * JavaScript last asked of it.
 *
 * Commands are done in the order given. Each answers with the state once it
 * has been taken up, which for a seek may be before the audio has moved: the
 * position reported is then the one asked for.
 */
export interface NativeAudio {
  /** Loads the episode in place of whatever is loaded, at `position` seconds, and plays it if `play`. */
  load(options: Command & Copy & { episode: PlayableEpisode; position: number; play: boolean }): Promise<NativeAudioState>
  /**
   * Plays what is loaded on: from the start if it is at its end, and loaded
   * afresh, where it was, if it failed. If there is a stored copy that isn't
   * what is loaded, that is loaded in its place.
   */
  play(options: Command & Copy): Promise<NativeAudioState>
  pause(options: Command): Promise<NativeAudioState>
  seek(options: Command & { position: number }): Promise<NativeAudioState>
  /** The speed of this and every later episode. */
  setSpeed(options: Command & { speed: number }): Promise<NativeAudioState>
  /** How many seconds the lock screen's skip buttons move by. Native code skips by them without JavaScript. */
  setSkip(options: Command & SkipSeconds): Promise<NativeAudioState>
  /** Stops, and forgets the episode. */
  stop(options: Command): Promise<NativeAudioState>
  /**
   * JavaScript has saved this position, and, with `ended`, has dealt with the
   * episode's end. Kept beside the episode, for a page that joins later.
   */
  saved(options: Command & { position: number; ended: boolean }): Promise<NativeAudioState>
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

/**
 * Which of an episode's files to play: its stored copy, or its stream if it
 * has none. The place in the episode is kept, but for one past a shorter
 * stored copy's end: it is brought back a little before that end, once played.
 */
export interface Copy {
  /**
   * Where the stored copy is (`NativeDownload.url`), as far as JavaScript
   * knows, or null. Native code also looks for one by itself whenever it loads
   * a file or plays one on, and passes over one that has gone or can't be
   * played: that can change while JavaScript is stopped.
   */
  localCopy: string | null
}

export interface NativeAudioState {
  /** The last command taken up. Missing before the first. */
  command?: string
  /** Missing when nothing is loaded. */
  loaded?: NativeLoaded
}

export interface NativeLoaded {
  /** As it was given to `load`. */
  episode: PlayableEpisode
  /**
   * `waiting` is told to play, with no sound yet or none just now: loading,
   * or waiting for the network. `failed` has given up on the file.
   */
  status: 'paused' | 'waiting' | 'playing' | 'failed'
  /** Seconds from the start. Stays put, to the digit, while paused. */
  position: number
  /** The file's own length in seconds. Missing until it is known. */
  duration?: number
  /** It has played to its end since it was last played, and JavaScript has not dealt with that yet (`saved`). */
  ended: boolean
  /** Where it was loaded, or last `saved`. */
  savedPosition: number
  /** The latest failure's domain and code, which hold no address. Missing if there was none. */
  error?: string
}
