import { iphoneServices } from './iphoneServices'
import type { Services } from './services'
import { FakeNativeBridge } from './test/fakeNativeBridge'

/**
 * What `npm run dev` runs: the iPhone app's page in a desktop browser, put
 * together as the iPhone app is, with the real sign-in and data, over the
 * stand-in native bridge that the tests use. So it plays nothing and downloads
 * nothing, and the sign-in is gone on a reload. It is a look at the screens
 * only. `main.tsx` imports it only in development, so it is in no build, which
 * `scripts/iphone/clientBuilds.test.ts` checks.
 */
export function lookAtTheScreens(): Services {
  return iphoneServices(new FakeNativeBridge().openPage())
}
