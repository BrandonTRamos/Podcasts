import type { NativeBridge } from './bridge'
import { capacitorAudio } from './capacitorAudio'
import { capacitorLog } from './capacitorLog'

/**
 * The native bridge over the Swift plugins. Only this and the files it is made
 * from import `@capacitor/core`, and only `iphoneServices.ts` imports this.
 */
export function capacitorBridge(): NativeBridge {
  return { audio: capacitorAudio(), log: capacitorLog() }
}
