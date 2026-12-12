import { registerPlugin } from '@capacitor/core'
import type { NativeBooks } from './books'

export function capacitorBooks(): NativeBooks {
  return registerPlugin<NativeBooks>('Books')
}
