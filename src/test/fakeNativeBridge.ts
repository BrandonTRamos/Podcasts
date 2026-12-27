import type { NativeBridge } from '../native/bridge'
import { FakeNativeBooks } from './fakeNativeBooks'
import { FakeNativeAudio } from './fakeNativeAudio'
import { FakeNativeAudioOutput } from './fakeNativeAudioOutput'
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
  readonly audioOutput = new FakeNativeAudioOutput()
  readonly books: FakeNativeBooks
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
    this.audio = new FakeNativeAudio(changes, id => downloads.copyOf(id))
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
      this.audioOutput.hide()
      this.audio.forgetListeners()
      this.downloads.forgetListeners()
      this.log.forgetListeners()
    }
    return {
      books: this.books.forPage(page, () => this.audio.stopBook()),
      audio: this.audio.forPage(page),
      audioOutput: this.audioOutput.forPage(page),
      changes: this.changes.forPage(page),
      downloads: this.downloads.forPage(page),
      log: this.log.forPage(page),
      tokens: this.tokens.forPage(page),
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
    return new FakeNativeBridge(this.changes, this.log, this.downloads, this.tokens, this.books)
  }
}
