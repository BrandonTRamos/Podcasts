import type { BookService } from '../books'
import type { NativeAudio } from './audio'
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
export interface NativeLibrary {
  books: BookService
  audio: NativeAudio
  changes: NativeChanges
  downloads: NativeDownloads
  log: NativeLog
}

export interface NativeBridge {
  verify?(owner: string, generation: string, unsaved?: string): Promise<boolean>
  pending(): Promise<string | undefined>
  prepare(owner: string): Promise<void>
  close(forget?: string): Promise<void>
  lock(): Promise<void>
  open(owner: string, original: boolean, generation: string, verified: boolean, unsaved?: string): Promise<NativeLibrary>
  /** For signing in alone (`iphoneSession.ts`). Nothing else may be given this. */
  tokens: NativeTokens
}

/** Some versions of the app's custom URL scheme lack secure-context-only randomUUID. */
export function capability() {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join('')
}
