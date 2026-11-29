import { amplifyServices, onLatestFailed } from './amplifyServices'
import { browserDevice } from './device'
import { createWebDownloads } from './downloads'
import { createIphonePlayer } from './iphonePlayer'
import { recordLatestFailures, recordLatestLoads } from './latestLog'
import { capacitorBridge } from './native/capacitorBridge'
import type { Services } from './services'

/**
 * The iPhone app's services, on the native bridge. `main.tsx` alone imports
 * this, and only in the iPhone app's build: Capacitor's code must stay out of
 * the web app's.
 */
export function iphoneServices(): Services {
  const bridge = capacitorBridge()
  const device = browserDevice()
  const log = device.playbackLog
  // Native audio can outlast the page. This is how the log shows that the page was loaded again beside it.
  log.record(`page loaded ${navigator.userAgent}`)
  onLatestFailed(recordLatestFailures(log))
  const { auth, data } = amplifyServices()
  return {
    auth,
    data: recordLatestLoads(data, log),
    player: createIphonePlayer(bridge.audio, log),
    device,
    // Until ticket 13. Native audio can't play the copies these store, so the iPhone's player streams every episode.
    downloads: createWebDownloads(device, data),
  }
}
