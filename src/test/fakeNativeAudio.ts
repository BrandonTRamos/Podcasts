import type { NativeAudio, NativeAudioState, NativeLoaded } from '../native/audio'
import type { FakeNativeChanges } from './fakeNativeChanges'

/**
 * Stands in for `AudioPlugin.swift` and the player behind it. Answers a tick
 * later, as native code does. It stores the place wherever it plays to, as if
 * it were always time to.
 */
export class FakeNativeAudio {
  /** What is loaded, or null. */
  loaded: NativeLoaded | null = null
  speed = 1
  /** The name of each call made, in order, but those that only read. */
  readonly calls: string[] = []
  #command: string | undefined
  #inBackground = false
  #listeners = new Set<(state: NativeAudioState) => void>()
  #failNext: string | null = null
  readonly #changes: FakeNativeChanges
  /** The place as last stored, or as loaded or adopted. */
  #storedPlace = 0

  constructor(changes: FakeNativeChanges) {
    this.#changes = changes
  }

  /** The native audio as one page sees it, until that page is no longer open. */
  forPage(page: { open: boolean }): NativeAudio {
    const gone = () => new Promise<NativeAudioState>(() => {})
    const command = async (name: string, id: string, act: () => void) => {
      if (!page.open) return gone()
      this.calls.push(name)
      if (this.#failNext === name) {
        this.#failNext = null
        throw new Error('Not done')
      }
      this.#command = id
      act()
      return this.#state()
    }
    return {
      load: ({ command: id, episode, position, play }) =>
        command('load', id, () => {
          this.#storePlace()
          this.#storedPlace = position
          this.loaded = { episode, status: play ? 'waiting' : 'paused', position }
        }),
      play: ({ command: id }) =>
        command('play', id, () => {
          if (!this.loaded) return
          if (this.loaded.position === this.loaded.duration) this.loaded.position = 0
          this.#change({ status: 'waiting', endedAt: undefined })
        }),
      pause: ({ command: id }) =>
        command('pause', id, () => {
          this.#storePlace()
          if (this.loaded && this.loaded.status !== 'failed') this.#change({ status: 'paused' })
        }),
      seek: ({ command: id, position }) => command('seek', id, () => this.#change({ position, endedAt: undefined })),
      adopt: ({ command: id, position }) =>
        command('adopt', id, () => {
          if (this.loaded?.status === 'playing' || this.loaded?.status === 'waiting') return
          this.#storedPlace = position
          this.#change({ position, endedAt: undefined })
        }),
      setSpeed: ({ command: id, speed }) => command('setSpeed', id, () => void (this.speed = speed)),
      stop: ({ command: id }) =>
        command('stop', id, () => {
          this.#storePlace()
          this.loaded = null
        }),
      endHandled: ({ command: id }) => command('endHandled', id, () => this.#change({ endedAt: undefined })),
      getState: async () => (page.open ? this.#state() : gone()),
      onState: (listener) => {
        this.#listeners.add(listener)
        return () => void this.#listeners.delete(listener)
      },
    }
  }

  forgetListeners() {
    this.#listeners.clear()
  }

  /** Sound comes out, the file's length now known if given, and the episode plays on to this position. */
  playTo(position: number, duration = this.loaded?.duration) {
    this.#report({ status: 'playing', position, duration })
  }

  /** Playback has run out of audio, and waits for more. */
  stall() {
    this.#report({ status: 'waiting' })
  }

  /** It pauses, though JavaScript never asked: a call, or the lock screen. */
  pauseByItself(position = this.loaded?.position ?? 0) {
    this.#report({ status: 'paused', position })
  }

  playToEnd() {
    this.#storedPlace = this.loaded?.duration ?? 0
    this.#report({ status: 'paused', position: this.#storedPlace, endedAt: Date.now() })
  }

  /** Native code gives up on the file. */
  fail(error = 'NSURLErrorDomain -1100') {
    this.#storePlace()
    this.#report({ status: 'failed', error })
  }

  /** The next call of this name is not done, and rejects. */
  refuseNext(name: 'load' | 'play' | 'pause' | 'seek') {
    this.#failNext = name
  }

  /** A state from before the latest command arrives late. */
  reportLate(state: Partial<NativeLoaded>) {
    if (!this.loaded) throw new Error('Nothing is loaded')
    const late = { command: 'an earlier command', loaded: { ...this.loaded, ...state } }
    this.#listeners.forEach((listener) => listener(late))
  }

  /** The app goes to the background, where native code reports nothing, or comes back. */
  background(hidden: boolean) {
    if (hidden) this.#storePlace()
    this.#inBackground = hidden
  }

  /** Stores the place, if it has moved. Nothing is stored for a failed episode. */
  #storePlace() {
    if (!this.loaded || this.loaded.status === 'failed' || this.loaded.position === this.#storedPlace) return
    const { episode, position } = this.loaded
    this.#storedPlace = position
    this.#changes.store({ kind: 'position', at: Date.now(), episodeId: episode.id, podcastId: episode.podcastId, position })
  }

  #change(change: Partial<NativeLoaded>) {
    if (this.loaded) this.loaded = { ...this.loaded, ...change }
  }

  #report(change: Partial<NativeLoaded>) {
    if (!this.loaded) throw new Error('Nothing is loaded')
    this.#change(change)
    this.#storePlace()
    if (this.#inBackground) return
    const state = this.#state()
    this.#listeners.forEach((listener) => listener(state))
  }

  #state(): NativeAudioState {
    return { command: this.#command, loaded: this.loaded ? { ...this.loaded } : undefined }
  }
}
