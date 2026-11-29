import type { NativeLine, NativeLog } from '../native/log'

/** Stands in for `PlaybackLogPlugin.swift` and the lines that native code keeps for it. */
export class FakeNativeLog {
  /** The lines that native code still keeps. */
  kept: NativeLine[] = []
  #log = 'log-1'
  #last = 0
  #inBackground = false
  #listeners = new Set<() => void>()
  #loseStored = false
  #unreadable = false

  /** The lines as one page sees them, until that page is no longer open. */
  forPage(page: { open: boolean }): NativeLog {
    const gone = () => new Promise<never>(() => {})
    return {
      read: async () => {
        if (!page.open) return gone()
        if (this.#unreadable) throw new Error('Not read')
        return { log: this.#log, lines: [...this.kept] }
      },
      stored: async ({ log, through }) => {
        if (!page.open || this.#loseStored) return gone()
        if (log === this.#log) this.kept = this.kept.filter(({ number }) => number > through)
      },
      onLines: (listener) => {
        this.#listeners.add(listener)
        return () => void this.#listeners.delete(listener)
      },
    }
  }

  forgetListeners() {
    this.#listeners.clear()
  }

  /** Native code writes a line, at this time. */
  write(text: string, at: string, episodeId?: string) {
    this.kept.push({ number: ++this.#last, at: Date.parse(at), text, episodeId })
    if (!this.#inBackground) this.#listeners.forEach((listener) => listener())
  }

  /** iOS ends the page between its storing lines and saying so, however often, until `false`. */
  loseStored(lose: boolean) {
    this.#loseStored = lose
  }

  /** The lines can't be read, as before the phone is first unlocked, or can again. */
  unreadable(unreadable: boolean) {
    this.#unreadable = unreadable
  }

  /** Native code has lost all that it kept, and so starts its numbers again. */
  startAgain() {
    this.kept = []
    this.#log = 'log-2'
    this.#last = 0
  }

  /** The app goes to the background, where native code tells JavaScript nothing, or comes back. */
  background(hidden: boolean) {
    this.#inBackground = hidden
  }
}
