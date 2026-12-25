import { cognitoUserPoolsTokenProvider } from 'aws-amplify/auth/cognito'
import { amplifyServices } from './amplifyServices'
import { browserDevice, legacyPlayerSettings } from './device'
import { assembleIphoneServices } from './iphoneAssembly'
import { recordLatestFailures, recordLatestLoads } from './latestLog'
import type { NativeBridge } from './native/bridge'
import { capacitorBridge } from './native/capacitorBridge'
import { localStorageText } from './playbackLog'
import type { Services } from './services'

/**
 * The iPhone app's services, on the native bridge. `main.tsx` uses it, and
 * `lookAtTheScreens.ts` for `npm run dev`. Amplify must already be configured,
 * and not be again: that sets where it keeps its tokens back to web storage. A
 * test, or `npm run dev`, gives its own bridge.
 */
export function iphoneServices(bridge: NativeBridge = capacitorBridge()): Services {
  return assembleIphoneServices({
    bridge,
    device: browserDevice(),
    legacySettings: legacyPlayerSettings(),
    logText: localStorageText('tincan.playbackLog'),
    backend(session, log) {
      cognitoUserPoolsTokenProvider.setKeyValueStorage(session.storage)
      // Native audio can outlast the page. This is how the log shows that the page was loaded again beside it.
      log.record(`page loaded ${navigator.userAgent}`)
      const { auth, data } = amplifyServices(recordLatestFailures(log), bridge.audio.configurePrepared)
      return { auth, data: recordLatestLoads(data, log) }
    },
  })
}
