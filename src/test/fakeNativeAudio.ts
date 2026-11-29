import type { NativeAudio, NativeAudioState, NativeLoaded } from '../native/audio'

/** Stands in for `AudioPlugin.swift` and the player behind it. Answers a tick later, as native code does. */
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

  /** The native audio as one page sees it, until that page is no longer open. */
  forPage(page: { open: boolean }): NativeAudio {
    const gone = () => new Promise<NativeAudioState>(() => {})
    const command = async (name: string, id: string, act: () => void) => {
      if (!page.open) return gone()
      this.calls.push(name)
      if (this.#failNext === name) {
        this.#failNext = null
        // Whatever an error says, an address among it, must stay out of the log.
        throw Object.assign(new Error('Not done: https://media.example.com/ep1.mp3'), { code: 'UNAVAILABLE' })
      }
      this.#command = id
      act()
      return this.#state()
    }
    return {
      load: ({ command: id, episode, position, play }) =>
        command('load', id, () => {
          this.loaded = { episode, status: play ? 'waiting' : 'paused', position, ended: false, savedPosition: position }
        }),
      play: ({ command: id }) =>
        command('play', id, () => {
          if (!this.loaded) return
          if (this.loaded.position === this.loaded.duration) this.loaded.position = 0
          this.#change({ status: 'waiting', ended: false })
        }),
      pause: ({ command: id }) =>
        command('pause', id, () => {
          if (this.loaded && this.loaded.status !== 'failed') this.#change({ status: 'paused' })
        }),
      seek: ({ command: id, position }) => command('seek', id, () => this.#change({ position, ended: false })),
      setSpeed: ({ command: id, speed }) => command('setSpeed', id, () => void (this.speed = speed)),
      stop: ({ command: id }) => command('stop', id, () => void (this.loaded = null)),
      saved: ({ command: id, position, ended }) =>
        command('saved', id, () => this.#change({ savedPosition: position, ...(ended && { ended: false }) })),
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
    this.#report({ status: 'paused', position: this.loaded?.duration ?? 0, ended: true })
  }

  /** Native code gives up on the file. */
  fail(error = 'NSURLErrorDomain -1100') {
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
    this.#inBackground = hidden
  }

  #change(change: Partial<NativeLoaded>) {
    if (this.loaded) this.loaded = { ...this.loaded, ...change }
  }

  #report(change: Partial<NativeLoaded>) {
    if (!this.loaded) throw new Error('Nothing is loaded')
    this.#change(change)
    if (this.#inBackground) return
    const state = this.#state()
    this.#listeners.forEach((listener) => listener(state))
  }

  #state(): NativeAudioState {
    return { command: this.#command, loaded: this.loaded ? { ...this.loaded } : undefined }
  }
}
