import type { NativeBridge } from './bridge'
import { capacitorAudio } from './capacitorAudio'
import { capacitorChanges } from './capacitorChanges'
import { capacitorDownloads } from './capacitorDownloads'
import { capacitorLog } from './capacitorLog'
import { capacitorTokens } from './capacitorTokens'

/**
 * The native bridge over the Swift plugins. Only this and the files it is made
 * from import `@capacitor/core`, and only `iphoneServices.ts` and the
 * simulator's entry (`simulator/main.tsx`) import this.
 */
export function capacitorBridge(): NativeBridge {
  return {
    audio: capacitorAudio(),
    changes: capacitorChanges(),
    downloads: capacitorDownloads(),
    log: capacitorLog(),
    tokens: capacitorTokens(),
  }
}
