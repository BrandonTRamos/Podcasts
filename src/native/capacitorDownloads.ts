import type { PluginListenerHandle } from '@capacitor/core'
import { scopedPlugin } from './scopedPlugin'
import { stopping } from './capacitorEvents'
import type { NativeDownloads, NativeDownloadsState } from './downloads'

/** `DownloadsPlugin.swift`, whose `jsName` this must be. */
interface DownloadsPlugin extends Omit<NativeDownloads, 'onState'> {
  addListener(event: 'state', listener: (state: NativeDownloadsState) => void): Promise<PluginListenerHandle>
}

export function capacitorDownloads(generation: string): NativeDownloads {
  const plugin = scopedPlugin<DownloadsPlugin>('Downloads', generation)
  return {
    read: () => plugin.read(),
    start: (options) => plugin.start(options),
    remove: (options) => plugin.remove(options),
    onState: (listener) => stopping(plugin.addListener('state', listener)),
  }
}
