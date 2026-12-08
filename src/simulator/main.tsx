import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from '../App'
import { browserDevice } from '../device'
import { assembleIphoneServices } from '../iphoneAssembly'
import { capacitorBridge } from '../native/capacitorBridge'
import { localStorageText } from '../playbackLog'
import { fakeAuth, fakeDataApi } from '../test/fakes'
import '../index.css'

/**
 * The simulator's build opens here, in place of `main.tsx`: the iPhone app's
 * services, put together as `iphoneServices.ts` does, over the real native
 * bridge but with a stand-in backend, so that nothing outside the runner is
 * asked anything. The UI tests run it on every pull request
 * (docs/iphone/simulator.md). `vite build --mode simulator` builds it, and no
 * signed build has it, which `scripts/iphone/clientBuilds.test.ts` checks.
 *
 * For now the stand-in backend knows one account, which no test signs in to:
 * it opens signed out, with nothing in the library.
 */
const services = assembleIphoneServices({
  bridge: capacitorBridge(),
  device: browserDevice(),
  logText: localStorageText('tincan.playbackLog'),
  backend: () => ({ auth: fakeAuth({ email: 'listener@example.com', password: 'not-a-real-password' }), data: fakeDataApi() }),
})

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App services={services} />
  </StrictMode>,
)
