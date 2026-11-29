import type { NativeBridge } from '../native/bridge'
import { FakeNativeAudio } from './fakeNativeAudio'
import { FakeNativeLog } from './fakeNativeLog'

/**
 * Stands in for the iPhone's native code, whose state outlasts the page.
 * Rendering a fresh `<App>` with new services over the same instance is a page
 * loaded again beside it. Each part is a fake of its own, for the test to
 * drive: it makes the part report something, then reads the screen.
 */
export class FakeNativeBridge {
  readonly audio = new FakeNativeAudio()
  readonly log = new FakeNativeLog()
  #endPage = () => {}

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
      this.log.forgetListeners()
    }
    return { audio: this.audio.forPage(page), log: this.log.forPage(page) }
  }

  /** iOS ends the web process. Native code carries on. */
  endPage() {
    this.#endPage()
  }
}
