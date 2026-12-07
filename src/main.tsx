import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import { configureAmplify, type Outputs } from './configureAmplify'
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

if (outputs) {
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
} else {
  dismissSplash()
  root.render(<p>amplify_outputs.json is missing. Start the sandbox with <code>npx ampx sandbox</code>.</p>)
}
