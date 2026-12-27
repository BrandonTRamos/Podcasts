import type { NativeAudioOutput, OutputPlacement } from '../native/audioOutput'

/** The picker belongs to the page even when the player survives a reload. */
export class FakeNativeAudioOutput {
  placement: OutputPlacement = { visible: false }

  forPage(page: { open: boolean }): NativeAudioOutput {
    return {
      place: async placement => {
        if (page.open) this.placement = placement
      },
    }
  }

  hide() {
    this.placement = { visible: false }
  }
}
