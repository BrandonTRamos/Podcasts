import type { NativeAudio } from './audio'
import type { NativeChanges } from './changes'
import type { NativeDownloads } from './downloads'
import type { NativeLog } from './log'

/**
 * The iPhone app's one way to native code: nothing else in the app touches
 * it. `capacitorBridge.ts` implements it over the Swift plugins, and tests use
 * `FakeNativeBridge`. Each part has its own file here, its own Swift plugin
 * and its own file beside the fake.
 */
export interface NativeBridge {
  audio: NativeAudio
  changes: NativeChanges
  downloads: NativeDownloads
  log: NativeLog
}
