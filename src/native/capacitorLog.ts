import type { PluginListenerHandle } from '@capacitor/core'
import { scopedPlugin } from './scopedPlugin'
import { stopping } from './capacitorEvents'
import type { NativeLog } from './log'

/** `PlaybackLogPlugin.swift`, whose `jsName` this must be. */
interface PlaybackLogPlugin extends Omit<NativeLog, 'onLines'> {
  addListener(event: 'lines', listener: () => void): Promise<PluginListenerHandle>
}

export function capacitorLog(generation: string): NativeLog {
  const plugin = scopedPlugin<PlaybackLogPlugin>('PlaybackLog', generation)
  return {
    read: () => plugin.read(),
    stored: (options) => plugin.stored(options),
    onLines: (listener) => stopping(plugin.addListener('lines', listener)),
  }
}
