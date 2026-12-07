import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { amplifyServices } from './amplifyServices'
import { App } from './App'
import { IS_IPHONE_APP } from './client'
import { configureAmplify, type Outputs } from './configureAmplify'
import { browserDevice } from './device'
import { createWebDownloads } from './downloads'
import { browserMediaSession, claimPlaybackAudioSession } from './mediaSession'
import { recordLastRun, recordPlayback } from './playbackLog'
import { createWebPlayer } from './player'
import { dismissSplash } from './splash'
import './index.css'

// Written by `npx ampx sandbox` (or the hosting build). Loaded with a glob so the
// app still typechecks and builds when the file is absent.
const outputs = Object.values(
  import.meta.glob<{ default: Outputs }>('../amplify_outputs.json', {
    eager: true,
  }),
)[0]?.default

const root = createRoot(document.getElementById('root')!)

// Keeps the app shell on the device, so TinCan opens with no network (see appShell.ts).
// The iPhone app opens from its own files, and its build has no worker (see vite.config.ts).
if (import.meta.env.PROD && !IS_IPHONE_APP && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {
      // Without it the app still works online; it just can't open offline.
    })
  })
}

// The mode is checked here and not with IS_IPHONE_APP, which would leave native code's half in the web app's build.
if (import.meta.env.MODE === 'iphone' && outputs) {
  configureAmplify(outputs)
  // `npm run dev` is a look at the screens, over the stand-in native bridge (see lookAtTheScreens.ts).
  const services = import.meta.env.DEV
    ? import('./lookAtTheScreens').then(({ lookAtTheScreens }) => lookAtTheScreens())
    : import('./iphoneServices').then(({ iphoneServices }) => iphoneServices())
  void services.then((services) =>
    root.render(
      <StrictMode>
        <App services={services} />
      </StrictMode>,
    ),
  )
} else if (outputs) {
  configureAmplify(outputs)
  claimPlaybackAudioSession()
  const audio = new Audio()
  const device = browserDevice()
  // Before this launch logs anything, as it reads the last line the run before left.
  recordLastRun(device.playbackLog, device.storage)
  recordPlayback(device.playbackLog, audio)
  const backend = amplifyServices()
  root.render(
    <StrictMode>
      <App
        services={{
          ...backend,
          player: createWebPlayer(audio, browserMediaSession(device.playbackLog), device.playbackLog),
          device,
          downloads: createWebDownloads(device, backend.data),
        }}
      />
    </StrictMode>,
  )
} else {
  dismissSplash()
  root.render(<p>amplify_outputs.json is missing. Start the sandbox with <code>npx ampx sandbox</code>.</p>)
}
