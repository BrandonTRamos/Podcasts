import { cognitoUserPoolsTokenProvider } from 'aws-amplify/auth/cognito'
import { amplifyServices, onLatestFailed } from './amplifyServices'
import { browserDevice } from './device'
import { createIphoneDownloads } from './iphoneDownloads'
import { createIphoneLog } from './iphoneLog'
import { createIphonePlayer } from './iphonePlayer'
import { createIphoneSession } from './iphoneSession'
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
 * the web app's. Amplify must already be configured, and not be again: that
 * sets where it keeps its tokens back to web storage.
 */
export function iphoneServices(): Services {
  const { tokens, ...bridge } = capacitorBridge()
  const log = createIphoneLog(bridge.log, localStorageText('tincan.playbackLog'))
  // Before anything that could ask for a token.
  const session = createIphoneSession(tokens, log)
  cognitoUserPoolsTokenProvider.setKeyValueStorage(session.storage)
  forgetAudioTest()
  const device = { ...browserDevice(), playbackLog: log }
  // Native audio can outlast the page. This is how the log shows that the page was loaded again beside it.
  log.record(`page loaded ${navigator.userAgent}`)
  onLatestFailed(recordLatestFailures(log))
  const { auth, data } = amplifyServices()
  const downloads = createIphoneDownloads(bridge.downloads, device)
  return {
    auth: session.withTokens(auth),
    data: recordLatestLoads(data, log),
    player: createIphonePlayer(bridge, log, downloads.known),
    device: session.withWaiting(device),
    downloads,
  }
}
