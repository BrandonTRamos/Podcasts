import { registerPlugin } from '@capacitor/core'

/** The audio plugin (`AudioPlugin.swift`). Each call answers with the player's state after it. */
export interface NativeAudio {
  /** Replaces the queue, and waits to be told to play. */
  setQueue(options: { items: { id: string; url: string; title: string }[] }): Promise<NativeState>
  play(): Promise<NativeState>
  pause(): Promise<NativeState>
  /** Answers once it is there. */
  seek(options: { position: number }): Promise<NativeState>
  setSpeed(options: { speed: number }): Promise<NativeState>
  getState(): Promise<NativeState>
}

export interface NativeState {
  status: string
  /** The player's speed now: 0 when paused. */
  rate: number
  /** The rest of what is playing is missing when nothing is loaded. */
  item?: string
  title?: string
  position?: number
  /** Missing until it is known. */
  duration?: number
  /** The latest error since the queue was set. */
  error?: string
}

/** What only the test screen needs (`AudioSpikePlugin.swift`). */
export interface NativeSpike {
  /** Writes the check's name into the native records. */
  startCheck(options: { label: string }): Promise<void>
  readRecords(): Promise<{ text: string; failures: number; lastFailure: string }>
  clearRecords(): Promise<void>
  copy(options: { text: string }): Promise<void>
  /** Answers once the file is stored. */
  store(options: { url: string }): Promise<StoredFile>
  getStored(): Promise<StoredFile>
}

export interface StoredFile {
  /** Missing when none is stored. */
  url?: string
  bytes?: number
  /** Bytes of a file being fetched; `expected` is -1 when not known. */
  received?: number
  expected?: number
}

export const nativeAudio = registerPlugin<NativeAudio>('Audio')
export const nativeSpike = registerPlugin<NativeSpike>('AudioSpike')
