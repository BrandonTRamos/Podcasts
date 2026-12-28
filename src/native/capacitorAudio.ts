import { registerPlugin, type PluginListenerHandle } from '@capacitor/core'
import type { NativeAudio, NativeAudioState, NativeLoaded } from './audio'
import { stopping } from './capacitorEvents'

type Snapshot = NativeAudioState & { mediaKey?: string }
type Playback = Omit<NativeAudioState, 'loaded'> & {
  mediaKey: string
  playback: Omit<NativeLoaded, 'episode' | 'book' | 'chapters'>
}

/** `AudioPlugin.swift`, whose `jsName` this must be. */
interface AudioPlugin extends Omit<NativeAudio, 'onState' | 'getState'> {
  getState(): Promise<Snapshot>
  addListener(event: 'state', listener: (event: Snapshot | Playback) => void): Promise<PluginListenerHandle>
}

/** Each listener keeps just the metadata named by the last full event.
 * A new page can join mid-playback after missing that event. In that case
 * fetch one full snapshot and ignore it if an event has already caught us up. */
function watch(plugin: AudioPlugin, listener: (state: NativeAudioState) => void) {
  let current: Snapshot | undefined
  let pending: { latest: Playback } | undefined
  let closed = false

  function receive(event: Snapshot | Playback) {
    if (closed) return
    if (!('playback' in event)) {
      pending = undefined
      current = event
      listener(event)
      return
    }
    const { mediaKey, playback, ...state } = event
    if (current?.loaded && current.mediaKey === mediaKey) {
      pending = undefined
      const { episode, book, chapters } = current.loaded
      const media = episode ? { episode, chapters } : { book, chapters }
      listener({ ...state, loaded: { ...media, ...playback } })
      return
    }
    if (pending) {
      pending.latest = event
      return
    }
    const request = pending = { latest: event }
    void plugin.getState().then(snapshot => {
      if (closed || pending !== request) return
      const { latest } = request
      pending = undefined
      // A pause or seek can overtake the read. Use its newer fields with the
      // matching metadata, or recover again if playback has moved on.
      if (latest === event) receive(snapshot)
      else {
        current = snapshot
        receive(latest)
      }
    }, () => { if (pending === request) pending = undefined })
  }
  const stop = stopping(plugin.addListener('state', receive))
  return () => {
    closed = true
    stop()
  }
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
    onState: listener => watch(plugin, listener),
  }
}
