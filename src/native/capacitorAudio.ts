import type { PluginListenerHandle } from '@capacitor/core'
import { scopedPlugin } from './scopedPlugin'
import type { NativeAudio, NativeAudioState } from './audio'
import { stopping } from './capacitorEvents'

/** `AudioPlugin.swift`, whose `jsName` this must be. */
interface AudioPlugin extends Omit<NativeAudio, 'onState'> {
  addListener(event: 'state', listener: (state: NativeAudioState) => void): Promise<PluginListenerHandle>
}

export function capacitorAudio(generation: string): NativeAudio {
  const plugin = scopedPlugin<AudioPlugin>('Audio', generation)
  return {
    loadBook: (options) => plugin.loadBook(options),
    load: (options) => plugin.load(options),
    play: (options) => plugin.play(options),
    pause: (options) => plugin.pause(options),
    seek: (options) => plugin.seek(options),
    adopt: (options) => plugin.adopt(options),
    setSpeed: (options) => plugin.setSpeed(options),
    setSkip: (options) => plugin.setSkip(options),
    setAudioEffects: (options) => plugin.setAudioEffects(options),
    stop: (options) => plugin.stop(options),
    setQueue: (options) => plugin.setQueue(options),
    next: (options) => plugin.next(options),
    getState: () => plugin.getState(),
    onState: (listener) => stopping(plugin.addListener('state', listener)),
  }
}
