import type { NativeDownload, NativeDownloads, NativeDownloadsState } from '../native/downloads'
import type { DownloadFailure } from '../services'

/**
 * Stands in for `DownloadsPlugin.swift`, what it keeps on the phone, and
 * iOS's background downloads. Names each download by its episode's title.
 */
export class FakeNativeDownloads {
  /** Each download asked for, in order: one that is resumed is here again. */
  readonly started: { title: string; address: string; artworkUrl: string | null }[] = []
  #downloads: NativeDownload[] = []
  #version = 0
  #inBackground = false
  #listeners = new Set<(state: NativeDownloadsState) => void>()
  #refuseNext: { name: 'start' | 'remove'; code: string } | null = null
  #unreadable = false
  #reading = Promise.resolve()
  #starting = Promise.resolve()

  /** The downloads as one page sees them, until that page is no longer open. */
  forPage(page: { open: boolean }): NativeDownloads {
    const gone = () => new Promise<never>(() => {})
    const refuse = (name: 'start' | 'remove') => {
      if (this.#refuseNext?.name !== name) return
      const { code } = this.#refuseNext
      this.#refuseNext = null
      // Whatever an error says, an address among it, must stay out of the log.
      throw Object.assign(new Error('Not done: https://media.example.com/ep1.mp3'), { code })
    }
    return {
      read: async () => {
        await this.#reading
        if (!page.open) return gone()
        if (this.#unreadable) throw Object.assign(new Error('Not read'), { code: 'UNAVAILABLE' })
        return this.#state()
      },
      start: async ({ episode, address, artworkUrl }) => {
        await this.#starting
        if (!page.open) return gone()
        refuse('start')
        const before = this.#downloads.find((download) => download.episode.id === episode.id)
        if (before?.status === 'downloading' || before?.status === 'downloaded') return this.#state()
        this.started.push({ title: episode.title, address, artworkUrl })
        if (before) this.#change(episode.title, { status: 'downloading', reason: undefined })
        else this.#downloads.push({ episode, status: 'downloading', bytes: 0 })
        this.#version++
        return this.#state()
      },
      remove: async ({ episodeId }) => {
        if (!page.open) return gone()
        refuse('remove')
        this.#downloads = this.#downloads.filter(({ episode }) => episode.id !== episodeId)
        this.#version++
        return this.#state()
      },
      onState: (listener) => {
        this.#listeners.add(listener)
        return () => void this.#listeners.delete(listener)
      },
    }
  }

  forgetListeners() {
    this.#listeners.clear()
  }

  /** What is kept of the episode's download, if anything. */
  of(title: string): NativeDownload | undefined {
    return this.#downloads.find(({ episode }) => episode.title === title)
  }

  /** This much of the file has arrived, of this many bytes if the host says. */
  arrive(title: string, bytes: number, total?: number) {
    this.#report(title, { bytes, total })
  }

  /** The whole file has arrived, and is stored. */
  finish(title: string, bytes = 1000) {
    this.#report(title, { status: 'downloaded', bytes, total: bytes, url: storedAt(title) })
  }

  /** iOS gives up on it, keeping this many bytes to go on from. */
  interrupt(title: string, bytes: number) {
    this.#report(title, { status: 'interrupted', bytes })
  }

  fail(title: string, reason: DownloadFailure) {
    this.#report(title, { status: 'failed', reason })
  }

  /** A state from before the latest one arrives late, in which the download was like this. */
  reportLate(title: string, change: Partial<NativeDownload>) {
    const downloads = this.#downloads.map((download) => (download.episode.title === title ? { ...download, ...change } : download))
    this.#listeners.forEach((listener) => listener({ version: this.#version - 1, downloads }))
  }

  /** The next call of this name is not done, and rejects. */
  refuseNext(name: 'start' | 'remove', code = 'UNAVAILABLE') {
    this.#refuseNext = { name, code }
  }

  /** What is kept can't be read, or can again. */
  unreadable(unreadable: boolean) {
    this.#unreadable = unreadable
  }

  /** Reading takes as long as it takes for the function returned to be called. */
  holdReading(): () => void {
    let release = () => {}
    this.#reading = new Promise((resolve) => (release = resolve))
    return release
  }

  /** The same for starting one. */
  holdStarting(): () => void {
    let release = () => {}
    this.#starting = new Promise((resolve) => (release = resolve))
    return release
  }

  /** The app goes to the background, where native code tells JavaScript nothing, or comes back. */
  background(hidden: boolean) {
    this.#inBackground = hidden
  }

  #change(title: string, change: Partial<NativeDownload>) {
    if (!this.of(title)) throw new Error(`Nothing is kept of a download of "${title}"`)
    this.#downloads = this.#downloads.map((download) =>
      download.episode.title === title ? { ...download, ...change } : download,
    )
    this.#version++
  }

  #report(title: string, change: Partial<NativeDownload>) {
    this.#change(title, change)
    if (this.#inBackground) return
    const state = this.#state()
    this.#listeners.forEach((listener) => listener(state))
  }

  #state(): NativeDownloadsState {
    return { version: this.#version, downloads: [...this.#downloads] }
  }
}

/** Where the fake stores the copy of the episode with this title. */
export const storedAt = (title: string) =>
  `file:///var/mobile/TinCan/Library/Application%20Support/Downloads/${encodeURIComponent(title)}.mp3`
