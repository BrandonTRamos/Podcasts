import { registerPlugin, type PluginListenerHandle } from '@capacitor/core'
import type { NativeAudio, NativeAudioState } from './audio'
import { stopping } from './capacitorEvents'

/** `AudioPlugin.swift`, whose `jsName` this must be. */
interface AudioPlugin extends Omit<NativeAudio, 'onState'> {
  addListener(event: 'state', listener: (state: NativeAudioState) => void): Promise<PluginListenerHandle>
}

export function capacitorAudio(): NativeAudio {
  const plugin = registerPlugin<AudioPlugin>('Audio')
  return {
    setAutomaticAdSkipping: options => plugin.setAutomaticAdSkipping(options),
    configurePrepared: (options) => plugin.configurePrepared(options),
    bindAccount: (options) => plugin.bindAccount(options),
    loadBook: (options) => plugin.loadBook(options),
    load: (options) => plugin.load(options),
    play: (options) => plugin.play(options),
    pause: (options) => plugin.pause(options),
    undoSkip: options => plugin.undoSkip(options),
    seek: (options) => plugin.seek(options),
    adopt: (options) => plugin.adopt(options),
    setSpeed: (options) => plugin.setSpeed(options),
    setSkip: (options) => plugin.setSkip(options),
    setAudioEffects: (options) => plugin.setAudioEffects(options),
    stop: (options) => plugin.stop(options),
    setQueue: (options) => plugin.setQueue(options),
    clearSequence: (options) => plugin.clearSequence(options),
    next: (options) => plugin.next(options),
    getState: () => plugin.getState(),
    onState: (listener) => stopping(plugin.addListener('state', listener)),
  }
}
