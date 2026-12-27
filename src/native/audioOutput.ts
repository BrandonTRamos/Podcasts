import type { Theme } from '../theme'

/** The page reserves this rectangle for iOS. Device names and the choice of output stay native. */
export type OutputPlacement =
  | { visible: false }
  | { visible: true; x: number; y: number; width: number; height: number; theme: Theme }

export interface NativeAudioOutput {
  /** Moves or removes the system picker and current output label. Never starts or stops playback. */
  place(placement: OutputPlacement): Promise<void>
}
