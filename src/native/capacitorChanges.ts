import { registerPlugin } from '@capacitor/core'
import type { NativeChanges } from './changes'

/** `ChangesPlugin.swift`, whose `jsName` this must be. */
export function capacitorChanges(): NativeChanges {
  const plugin = registerPlugin<NativeChanges>('Changes')
  return {
    adoptLegacy: (options) => plugin.adoptLegacy(options),
    read: (options) => plugin.read(options),
    reconcileSequence: (options) => plugin.reconcileSequence(options),
    reconcile: (options) => plugin.reconcile(options),
    remove: (options) => plugin.remove(options),
    forget: (options) => plugin.forget(options),
  }
}
