import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from '../App'
import { browserDevice } from '../device'
import { assembleIphoneServices } from '../iphoneAssembly'
import { capacitorBridge } from '../native/capacitorBridge'
import { localStorageText } from '../playbackLog'
import { dismissSplash } from '../splash'
import { standInBackend } from '../test/standInBackend'
import { launchSettings } from './launchSettings'
import '../index.css'

/**
 * The simulator's build opens here, in place of `main.tsx`: the iPhone app's
 * services, put together as `iphoneServices.ts` does, over the real native
 * bridge but with the stand-in backend, so that nothing outside the runner is
 * asked anything. The UI tests run it on every pull request
 * (docs/iphone/simulator.md). `vite build --mode simulator` builds it, and no
 * signed build has it, which `scripts/iphone/clientBuilds.test.ts` checks.
 *
 * Sign-in is Amplify's own, over the stand-in Cognito, which takes any
 * password, so its tokens go to the simulator's keychain. The data service
 * starts from the library that the flow named in its launch settings, whose
 * episodes may be on the runner's audio server that they also name, and keeps
 * what is saved to it in web storage, which a fresh start empties.
 */
const root = createRoot(document.getElementById('root')!)
try {
  const { library, audioServer } = launchSettings(window as { tincanLaunch?: unknown })
  const services = assembleIphoneServices({
    bridge: capacitorBridge(),
    device: browserDevice(),
    logText: localStorageText('tincan.playbackLog'),
    backend: standInBackend({ library, audioServer, keptIn: localStorageText('tincan.standIn') }),
  })
  root.render(
    <StrictMode>
      <App services={services} />
    </StrictMode>,
  )
} catch (error) {
  dismissSplash()
  // Shown, so that a flow that fails here says why in what UI tests read.
  root.render(<p role="alert">{String(error)}</p>)
}
