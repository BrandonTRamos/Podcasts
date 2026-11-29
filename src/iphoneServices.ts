import { amplifyServices, onLatestFailed } from './amplifyServices'
import { browserDevice } from './device'
import { createWebDownloads } from './downloads'
import { createIphoneLog } from './iphoneLog'
import { createIphonePlayer } from './iphonePlayer'
import { recordLatestFailures, recordLatestLoads } from './latestLog'
import { capacitorBridge } from './native/capacitorBridge'
import { localStorageText } from './playbackLog'
import type { Services } from './services'

/** Forgets what ticket 02's audio test screen kept in web storage, addresses among it. */
function forgetAudioTest() {
  try {
    for (const key of Object.keys(localStorage)) if (key.startsWith('tincan.audioSpike')) localStorage.removeItem(key)
  } catch {
    // Storage is unavailable.
  }
}

/**
 * The iPhone app's services, on the native bridge. `main.tsx` alone imports
 * this, and only in the iPhone app's build: Capacitor's code must stay out of
 * the web app's.
 */
export function iphoneServices(): Services {
  forgetAudioTest()
  const bridge = capacitorBridge()
  const log = createIphoneLog(bridge.log, localStorageText('tincan.playbackLog'))
  const device = { ...browserDevice(), playbackLog: log }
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
