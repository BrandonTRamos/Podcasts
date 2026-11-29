import type { PlayableEpisode, SkipSeconds } from '../services'

/**
 * Native audio (`AudioPlugin.swift`). It plays on while JavaScript is stopped
 * or its page is loaded again, so what it reports is the truth, and not what
 * JavaScript last asked of it. It stores the listener's place as it moves, as
 * listening changes (`changes.ts`). JavaScript never saves one of its own.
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
  /**
   * Moves to a place that was saved on another device, unless it is playing.
   * That is no change made here, so none is stored: with the time now, it
   * would win over anything changed elsewhere since.
   */
  adopt(options: Command & { position: number }): Promise<NativeAudioState>
  /** The speed of this and every later episode. */
  setSpeed(options: Command & { speed: number }): Promise<NativeAudioState>
  /** How many seconds the lock screen's skip buttons move by. Native code skips by them without JavaScript. */
  setSkip(options: Command & SkipSeconds): Promise<NativeAudioState>
  /** Stops, and forgets the episode. */
  stop(options: Command): Promise<NativeAudioState>
  /**
   * The upcoming queue, in the order it is to play, in place of the one
   * before. Native code moves on through it by itself, and says so in an
   * event. `known` names the events that this queue takes account of. Native
   * code leaves out of it any episode that another event says was taken, so
   * one given late can't bring that back.
   *
   * To be given only once everything stored has been taken
   * (`NativeChanges.read`), or where an episode starts could be out of date.
   */
  setQueue(options: Command & { queue: QueuedEpisode[]; known: string[] }): Promise<NativeAudioState>
  /** Plays the next queued episode, other than the one loaded, in its place. Does nothing if there is none. */
  next(options: Command): Promise<NativeAudioState>
  /** The backend has what these events changed, by their IDs, so they can be forgotten. With no IDs, all are. */
  eventsHandled(options: Command & { ids?: string[] }): Promise<NativeAudioState>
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

/** An episode in the queue that native code holds, as it would be given to `load`. */
export interface QueuedEpisode extends Copy {
  episode: PlayableEpisode
  /** Where to start it, in seconds. */
  position: number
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
  /** Oldest first: every event since the app started that has not been said to be handled. */
  events: NativeEvent[]
}

/**
 * Something that native code did by itself, for JavaScript to deal with. It is
 * kept for a page that joins later, but doesn't outlast the app (ticket 11).
 */
export type NativeEvent = EpisodeFinished | EpisodeTaken

interface AnyNativeEvent {
  /** Unlike any other event's, whichever run of the app it was in. */
  id: string
  /** When it happened, in whole milliseconds since 1970, by the phone's clock. */
  at: number
  episodeId: string
  podcastId: string
}

/** The episode played to its end, which was here, in seconds. */
export interface EpisodeFinished extends AnyNativeEvent {
  kind: 'finished'
  position: number
}

/** Native code took the episode from the queue, to play it or to pass it over. */
export interface EpisodeTaken extends AnyNativeEvent {
  kind: 'taken'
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
  /** The latest failure's domain and code, which hold no address. Missing if there was none. */
  error?: string
}
