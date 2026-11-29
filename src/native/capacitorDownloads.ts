import { registerPlugin, type PluginListenerHandle } from '@capacitor/core'
import type { NativeDownloads, NativeDownloadsState } from './downloads'

/** `DownloadsPlugin.swift`, whose `jsName` this must be. */
interface DownloadsPlugin extends Omit<NativeDownloads, 'onState'> {
  addListener(event: 'state', listener: (state: NativeDownloadsState) => void): Promise<PluginListenerHandle>
}

export function capacitorDownloads(): NativeDownloads {
  const plugin = registerPlugin<DownloadsPlugin>('Downloads')
  return {
    read: () => plugin.read(),
    start: (options) => plugin.start(options),
    remove: (options) => plugin.remove(options),
    onState(listener) {
      const added = plugin.addListener('state', listener)
      return () => void added.then((handle) => handle.remove())
    },
  }
}
