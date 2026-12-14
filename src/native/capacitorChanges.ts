import { scopedPlugin } from './scopedPlugin'
import type { NativeChanges } from './changes'

/** `ChangesPlugin.swift`, whose `jsName` this must be. */
export function capacitorChanges(generation: string): NativeChanges {
  const plugin = scopedPlugin<NativeChanges>('Changes', generation)
  return {
    read: (options) => plugin.read(options),
    reconcile: (options) => plugin.reconcile(options),
    remove: (options) => plugin.remove(options),
    forget: (options) => plugin.forget(options),
  }
}
