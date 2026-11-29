import { cognitoUserPoolsTokenProvider } from 'aws-amplify/auth/cognito'
import { amplifyServices } from './amplifyServices'
import { browserDevice } from './device'
import { assembleIphoneServices } from './iphoneAssembly'
import { recordLatestFailures, recordLatestLoads } from './latestLog'
import type { NativeBridge } from './native/bridge'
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
 * sets where it keeps its tokens back to web storage. A test gives its own
 * bridge.
 */
export function iphoneServices(bridge: NativeBridge = capacitorBridge()): Services {
  return assembleIphoneServices({
    bridge,
    device: browserDevice(),
    logText: localStorageText('tincan.playbackLog'),
    backend(session, log) {
      cognitoUserPoolsTokenProvider.setKeyValueStorage(session.storage)
      forgetAudioTest()
      // Native audio can outlast the page. This is how the log shows that the page was loaded again beside it.
      log.record(`page loaded ${navigator.userAgent}`)
      const { auth, data } = amplifyServices(recordLatestFailures(log))
      return { auth, data: recordLatestLoads(data, log) }
    },
  })
}
