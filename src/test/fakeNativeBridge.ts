import type { NativeBridge } from '../native/bridge'
import { FakeNativeBooks } from './fakeNativeBooks'
import { FakeNativeAudio } from './fakeNativeAudio'
import { FakeNativeChanges } from './fakeNativeChanges'
import { FakeNativeDownloads } from './fakeNativeDownloads'
import { FakeNativeLog } from './fakeNativeLog'
import { FakeNativeTokens } from './fakeNativeTokens'

/**
 * Stands in for the iPhone's native code, whose state outlasts the page.
 * Rendering a fresh `<App>` with new services over the same instance is a page
 * loaded again beside it. Each part is a fake of its own, for the test to
 * drive: it makes the part report something, then reads the screen.
 */
export class FakeNativeBridge {
  readonly changes: FakeNativeChanges
  readonly downloads: FakeNativeDownloads
  readonly log: FakeNativeLog
  readonly tokens: FakeNativeTokens
  readonly audio: FakeNativeAudio
  readonly books: FakeNativeBooks
  private state: { pending?: string; original?: string; guests: Map<string, FakeNativeBridge> } = { guests: new Map() }
  #endPage = () => {}

  constructor(
    changes = new FakeNativeChanges(),
    log = new FakeNativeLog(),
    downloads = new FakeNativeDownloads(),
    tokens = new FakeNativeTokens(),
    books = new FakeNativeBooks(),
  ) {
    this.changes = changes
    this.downloads = downloads
    this.log = log
    this.tokens = tokens
    this.books = books
    this.audio = new FakeNativeAudio(changes)
  }

  /**
   * Connects a page to native code, in place of the one before. `endPage`
   * cuts it off, as when iOS ends the web process: whatever it does from then
   * on (such as when its test unmounts it) goes nowhere.
   */
  openPage(): NativeBridge {
    this.#endPage()
    const page = { open: true }
    this.#endPage = () => {
      page.open = false
      this.audio.forgetListeners()
      this.downloads.forgetListeners()
      this.log.forgetListeners()
    }
    let bound = { open: false }
    const stop = () => {
      bound.open = false
      this.audio.stopForSwitch()
    }
    const books = this.books.forPage(page, () => this.audio.stopBook())
    return {
      tokens: this.tokens.forPage(page),
      pending: async () => this.state.pending,
      prepare: async owner => { this.state.pending = owner; stop() },
      lock: async () => stop(),
      close: async owner => {
        stop()
        await books.disconnect()
        if (owner) {
          const storage = this.state.original === owner ? this : this.state.guests.get(owner)
          await storage?.changes.forPage(page).forget({})
        }
        this.state.pending = undefined
      },
      open: async (owner, original) => {
        if (original) this.state.original = owner
        if (!original && !this.state.guests.has(owner)) this.state.guests.set(owner, new FakeNativeBridge())
        const storage = original ? this : this.state.guests.get(owner)!
        bound.open = false
        bound = { open: true }
        const session = bound
        const access = { get open() { return page.open && session.open } }
        return {
          books: storage.books.forPage(access, () => storage.audio.stopBook()),
          audio: storage.audio.forPage(access),
          changes: storage.changes.forPage(access),
          downloads: storage.downloads.forPage(access),
          log: storage.log.forPage(access),
        }
      },
    }
  }

  /** The app goes to the background, where no part of native code may tell JavaScript anything, or comes back. */
  background(hidden: boolean) {
    this.audio.background(hidden)
    this.books.hidden = hidden
    this.downloads.background(hidden)
    this.log.background(hidden)
  }

  /** iOS ends the web process. Native code carries on. */
  endPage() {
    this.#endPage()
  }

  /**
   * The app ends, and its page with it: iOS ends it, the listener swipes it
   * away, or the phone is restarted. Returns native code as the next launch
   * starts it, with only what is stored on the phone.
   */
  endApp(): FakeNativeBridge {
    this.#endPage()
    const next = new FakeNativeBridge(this.changes, this.log, this.downloads, this.tokens, this.books)
    next.state = this.state
    return next
  }
}
