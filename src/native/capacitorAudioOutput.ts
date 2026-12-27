import { registerPlugin } from '@capacitor/core'
import type { NativeAudioOutput } from './audioOutput'

export function capacitorAudioOutput(): NativeAudioOutput {
  const plugin = registerPlugin<NativeAudioOutput>('AudioOutput')
  return { place: placement => plugin.place(placement) }
}
