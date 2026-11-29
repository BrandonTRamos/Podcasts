import { registerPlugin, type PluginListenerHandle } from '@capacitor/core'
import type { NativeAudio, NativeAudioState } from './audio'

/** `AudioPlugin.swift`, whose `jsName` this must be. */
interface AudioPlugin extends Omit<NativeAudio, 'onState'> {
  addListener(event: 'state', listener: (state: NativeAudioState) => void): Promise<PluginListenerHandle>
}

export function capacitorAudio(): NativeAudio {
  const plugin = registerPlugin<AudioPlugin>('Audio')
  return {
    load: (options) => plugin.load(options),
    play: (options) => plugin.play(options),
    pause: (options) => plugin.pause(options),
    seek: (options) => plugin.seek(options),
    adopt: (options) => plugin.adopt(options),
    setSpeed: (options) => plugin.setSpeed(options),
    setSkip: (options) => plugin.setSkip(options),
    stop: (options) => plugin.stop(options),
    setQueue: (options) => plugin.setQueue(options),
    next: (options) => plugin.next(options),
    eventsHandled: (options) => plugin.eventsHandled(options),
    getState: () => plugin.getState(),
    onState(listener) {
      const added = plugin.addListener('state', listener)
      return () => void added.then((handle) => handle.remove())
    },
  }
}
