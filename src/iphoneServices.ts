import { cognitoUserPoolsTokenProvider } from 'aws-amplify/auth/cognito'
import { amplifyServices, isLegacyOwner } from './amplifyServices'
import { browserDevice } from './device'
import { assembleIphoneServices, type Phone } from './iphoneAssembly'
import { recordLatestFailures, recordLatestLoads } from './latestLog'
import type { NativeBridge } from './native/bridge'
import { capacitorBridge } from './native/capacitorBridge'
import { localStorageText } from './playbackLog'
import type { DataApi } from './services'

/** Configure Amplify before installing storage; configure resets it to web storage. */
export function iphoneServices(bridge: NativeBridge = capacitorBridge(), options?: {
  data: DataApi
  legacyOwner(owner: string): Promise<boolean>
  restart(): void
}): Phone {
  return assembleIphoneServices({
    bridge,
    device: browserDevice(),
    logText: localStorageText('tincan.playbackLog'),
    legacyOwner: options?.legacyOwner ?? isLegacyOwner,
    restart: options?.restart ?? (() => {
      location.reload()
      // No sign-in form in the old realm, even if WebKit defers navigation.
      return new Promise<never>(() => {})
    }),
    backend(session) {
      cognitoUserPoolsTokenProvider.setKeyValueStorage(session.storage)
      return {
        auth: amplifyServices().auth,
        data(binding, log) {
          if (options) return options.data
          log.record(`page loaded ${navigator.userAgent}`)
          return recordLatestLoads(amplifyServices(recordLatestFailures(log), binding).data, log)
        },
      }
    },
  })
}
