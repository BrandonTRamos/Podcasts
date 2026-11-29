import { registerPlugin, type PluginListenerHandle } from '@capacitor/core'
import type { NativeLog } from './log'

/** `PlaybackLogPlugin.swift`, whose `jsName` this must be. */
interface PlaybackLogPlugin extends Omit<NativeLog, 'onLines'> {
  addListener(event: 'lines', listener: () => void): Promise<PluginListenerHandle>
}

export function capacitorLog(): NativeLog {
  const plugin = registerPlugin<PlaybackLogPlugin>('PlaybackLog')
  return {
    read: () => plugin.read(),
    stored: (options) => plugin.stored(options),
    onLines(listener) {
      const added = plugin.addListener('lines', listener)
      return () => void added.then((handle) => handle.remove())
    },
  }
}
