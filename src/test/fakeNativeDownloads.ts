import type { NativeDownload, NativeDownloads, NativeDownloadsEvent, NativeDownloadsState } from '../native/downloads'
import type { DownloadFailure } from '../services'

/**
 * Stands in for `DownloadsPlugin.swift`, what it keeps on the phone, and
 * iOS's background downloads. Names each download by its episode's title.
 */
export class FakeNativeDownloads {
  /** Each download asked for, in order: one that is resumed is here again. */
  readonly started: { title: string; address: string; artworkUrl: string | null }[] = []
  legacy: NativeDownload[] = []
  #downloads: NativeDownload[] = []
  #owner?: string
  #binding?: string
  #version = 0
  #snapshot = 0
  #inBackground = false
  #settled = true
  #listeners = new Set<(state: NativeDownloadsEvent) => void>()
  #refuseNext: { name: 'start' | 'remove'; code: string } | null = null
  refuseClear = false
  #unreadable = false
  #reading = Promise.resolve()
  #answering = Promise.resolve()
  #starting = Promise.resolve()
  #removing = Promise.resolve()
  #whenRemoving = () => {}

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
    const check = (binding: string) => {
      if (!binding || binding !== this.#binding) throw Object.assign(new Error('Replaced'), { code: 'REPLACED' })
    }
    return {
      bindAccount: async ({ owner, adoptLegacy }) => {
        if (!page.open) return gone()
        if (owner && this.#owner && this.#owner !== owner) throw new Error('Cleanup required')
        if (owner && adoptLegacy) {
          this.#downloads.push(...this.legacy.filter((old) => !this.#downloads.some((d) => d.episode.id === old.episode.id)))
          this.legacy = []
        }
        if (owner) this.#owner = owner
        this.#binding = owner ? String(++this.#version) : undefined
        return { binding: this.#binding ?? '' }
      },
      clear: async ({ owner }) => {
        if (this.refuseClear) throw Object.assign(new Error('Not cleared'), { code: 'UNAVAILABLE' })
        if (!page.open) return gone()
        if (this.#owner !== owner) return
        this.#binding = undefined
        this.#owner = undefined
        this.#downloads = []
      },
      read: async ({ binding }) => {
        await this.#reading
        if (!page.open) return gone()
        check(binding)
        if (this.#unreadable) throw Object.assign(new Error('Not read'), { code: 'UNAVAILABLE' })
        const state = this.#state()
        await this.#answering
        return state
      },
      start: async ({ binding, episode, address, artworkUrl }) => {
        await this.#starting
        if (!page.open) return gone()
        check(binding)
        refuse('start')
        const before = this.#downloads.find((download) => download.episode.id === episode.id)
        if (before?.status === 'downloading' || before?.status === 'downloaded') return this.#state()
        this.started.push({ title: episode.title, address, artworkUrl })
        // Only one that is interrupted has anything to go on from.
        const bytes = before?.status === 'interrupted' ? before.bytes : 0
        if (before) this.#change(episode.title, { status: 'downloading', bytes, reason: undefined, startAgain: undefined })
        else this.#downloads.push({ episode, status: 'downloading', bytes: 0 })
        this.#version++
        return this.#state()
      },
      remove: async ({ binding, episodeId }) => {
        this.#whenRemoving()
        await this.#removing
        if (!page.open) return gone()
        check(binding)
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

  copyOf(id: string) {
    return this.#downloads.find(d => d.episode.id === id && d.status === 'downloaded')?.url ?? null
  }

  /** The titles of those that iOS is fetching. */
  running(): string[] {
    return this.#downloads.filter(({ status }) => status === 'downloading').map(({ episode }) => episode.title)
  }

  /** This much of the file has arrived, of this many bytes if the host says. */
  arrive(title: string, bytes: number, total?: number) {
    this.#change(title, { bytes, total })
    if (this.#inBackground) return
    const progress = this.#downloads.filter(file => file.status === 'downloading')
      .map(({ episode, bytes, total }) => ({ id: episode.id, bytes, total }))
    const event = { binding: this.#binding ?? '', version: this.#version, since: this.#snapshot, progress }
    this.#listeners.forEach(listener => listener(event))
  }

  /** The whole file has arrived, and is stored. */
  finish(title: string, bytes = 1000, adFree?: true) {
    this.#report(title, { status: 'downloaded', bytes, total: bytes, url: storedAt(title), adFree })
  }

  /** iOS gives up on it, keeping this many bytes to go on from. */
  interrupt(title: string, bytes: number, reason?: 'unavailable') {
    this.#report(title, { status: 'interrupted', bytes, reason })
  }

  /** iOS can't go on from what it had kept of it. */
  cannotGoOn(title: string) {
    this.#report(title, { status: 'interrupted', bytes: 0, startAgain: true })
  }

  /** Its stored file has gone, or is no longer whole. */
  lose(title: string) {
    this.#report(title, { status: 'lost', url: undefined })
  }

  fail(title: string, reason: DownloadFailure) {
    this.#report(title, { status: 'failed', reason })
  }

  /** A state from before the latest one arrives late, in which the download was like this. */
  reportLate(title: string, change: Partial<NativeDownload>) {
    const downloads = this.#downloads.map((download) => (download.episode.title === title ? { ...download, ...change } : download))
    this.#listeners.forEach((listener) => listener({ ...this.#state(), version: this.#version - 1, downloads }))
  }

  /**
   * iOS may still have something to report, as for a while after the app is
   * opened. Returns what says that it has had its time.
   */
  awaitReports(): () => void {
    this.#settled = false
    return () => {
      this.#settled = true
      this.#changed()
    }
  }

  /** Returns what reports the state as it is now, however much later that is. */
  delayReport(): () => void {
    const state = this.#state()
    return () => this.#listeners.forEach((listener) => listener(state))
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

  /** The same, but for the answer to reading to arrive: it is how things are as it was asked. */
  holdAnswer(): () => void {
    let release = () => {}
    this.#answering = new Promise((resolve) => (release = resolve))
    return release
  }

  /** The same for starting one. */
  holdStarting(): () => void {
    let release = () => {}
    this.#starting = new Promise((resolve) => (release = resolve))
    return release
  }

  /** The same for removing one. */
  holdRemoving(): () => void {
    let release = () => {}
    this.#removing = new Promise((resolve) => (release = resolve))
    return release
  }

  /** Calls this as native code is asked to remove one. */
  whenRemoving(listener: () => void) {
    this.#whenRemoving = listener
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
    this.#changed()
  }

  #changed() {
    this.#version++
    if (this.#inBackground) return
    const state = this.#state()
    this.#listeners.forEach((listener) => listener(state))
  }

  #state(): NativeDownloadsState {
    this.#snapshot = this.#version
    return { binding: this.#binding ?? '', version: this.#version, settled: this.#settled, downloads: [...this.#downloads] }
  }
}

/** Where the fake stores the copy of the episode with this title. */
export const storedAt = (title: string) =>
  `file:///var/mobile/TinCan/Library/Application%20Support/Downloads/${encodeURIComponent(title)}.mp3`
