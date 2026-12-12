import type { NativeBridge } from './bridge'
import { capacitorBooks } from './capacitorBooks'
import { capacitorAudio } from './capacitorAudio'
import { capacitorChanges } from './capacitorChanges'
import { capacitorDownloads } from './capacitorDownloads'
import { capacitorLog } from './capacitorLog'
import { capacitorTokens } from './capacitorTokens'

/**
 * The native bridge over the Swift plugins. Only this and the files it is made
 * from import `@capacitor/core`, and only `iphoneServices.ts` imports this.
 */
export function capacitorBridge(): NativeBridge {
  return {
    books: capacitorBooks(),
    audio: capacitorAudio(),
    changes: capacitorChanges(),
    downloads: capacitorDownloads(),
    log: capacitorLog(),
    tokens: capacitorTokens(),
  }
}
