import { registerPlugin, type PluginListenerHandle } from '@capacitor/core'
import { stopping } from './capacitorEvents'
import type { NativeDownloads, NativeDownloadsState } from './downloads'

/** `DownloadsPlugin.swift`, whose `jsName` this must be. */
interface DownloadsPlugin extends Omit<NativeDownloads, 'onState'> {
  addListener(event: 'state', listener: (state: NativeDownloadsState) => void): Promise<PluginListenerHandle>
}

export function capacitorDownloads(): NativeDownloads {
  const plugin = registerPlugin<DownloadsPlugin>('Downloads')
  return {
    clear: (options) => plugin.clear(options),
    bindAccount: (options) => plugin.bindAccount(options),
    read: (options) => plugin.read(options),
    start: (options) => plugin.start(options),
    remove: (options) => plugin.remove(options),
    onState: (listener) => stopping(plugin.addListener('state', listener)),
  }
}
