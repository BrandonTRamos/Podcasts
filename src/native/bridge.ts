import type { BookService } from '../books'
import type { NativeAudio } from './audio'
import type { NativeAudioOutput } from './audioOutput'
import type { NativeChanges } from './changes'
import type { NativeDownloads } from './downloads'
import type { NativeLog } from './log'
import type { NativeTokens } from './tokens'

/**
 * The iPhone app's one way to native code: nothing else in the app touches
 * it. `capacitorBridge.ts` implements it over the Swift plugins, and tests use
 * `FakeNativeBridge`. Each part has its own file here, its own Swift plugin
 * and its own file beside the fake.
 */
export interface NativeBridge {
  books: BookService & {
    bindAccount(options: { owner?: string; clearing?: string; adoptLegacy?: boolean }): Promise<void>
  }
  audio: NativeAudio
  audioOutput: NativeAudioOutput
  changes: NativeChanges
  downloads: NativeDownloads
  log: NativeLog
  /** For signing in alone (`iphoneSession.ts`). Nothing else may be given this. */
  tokens: NativeTokens
}
