import { registerPlugin } from '@capacitor/core'
import type { NativeChanges } from './changes'

/** `ChangesPlugin.swift`, whose `jsName` this must be. */
export function capacitorChanges(): NativeChanges {
  const plugin = registerPlugin<NativeChanges>('Changes')
  return {
    read: () => plugin.read(),
    remove: (options) => plugin.remove(options),
    forget: (options) => plugin.forget(options),
  }
}
