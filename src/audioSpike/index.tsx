/**
 * Ticket 02's test screen, which only the iPhone build has. To remove it,
 * keeping the player: delete this folder, undo its lines in `main.tsx` and
 * `clientBuilds.test.ts`, delete `AudioSpikePlugin.swift` and its lines in
 * `project.pbxproj`, stop registering it in `TinCanViewController.swift`, take
 * `report.ts` out of the comment on `tickSeconds` in `QueuePlayer.swift`, and
 * update the README: delete its "Temporary" paragraph, and what it says the
 * test screen does to the records.
 */
import { Amplify } from 'aws-amplify'
import type { Root } from 'react-dom/client'
import { amplifyServices } from '../amplifyServices'
import { dismissSplash } from '../splash'
import { AudioSpikeScreen } from './AudioSpikeScreen'
import { nativeAudio, nativeSpike } from './native'

/** Gives the page to the test screen. */
export function showAudioSpike(root: Root, outputs: Parameters<typeof Amplify.configure>[0] | undefined) {
  if (outputs) Amplify.configure(outputs)
  root.render(
    <AudioSpikeScreen
      native={{ audio: nativeAudio, spike: nativeSpike }}
      observeEpisodes={outputs ? amplifyServices().data.observeLatestEpisodes : null}
    />,
  )
  dismissSplash()
}

/** Adds the button that opens the test screen, over the app's own screens. */
export function addAudioSpikeButton() {
  const button = document.createElement('button')
  button.textContent = 'Audio test'
  button.style.cssText = 'position:fixed;right:0.75rem;top:calc(env(safe-area-inset-top) + 4rem);z-index:900;box-shadow:var(--shadow)'
  // Loads the page afresh, so the web player is gone before native audio starts.
  button.addEventListener('click', () => window.location.replace('/?audio-test'))
  document.body.append(button)
}
