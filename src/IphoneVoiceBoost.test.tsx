import { screen, waitFor, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { audioEffectChecks, launch, playFirst, renderShow } from './test/audioEffects'
import { FakeNativeBridge } from './test/fakes'
import { first } from './test/shows'
import { miniPlayer } from './test/ui'

describe('Voice Boost on the iPhone app', () => {
  const checks = audioEffectChecks('Voice Boost')

  it('defaults to off inside the speed panel, toggles live while playing without pausing or reloading, and marks the speed button active', checks.whilePlaying)
  it('toggles while paused without starting playback, and stays active on resume', checks.whilePaused)
  it('persists across full app relaunch, syncs to native audio on launch, and survives web-view reload while playing', async () => {
    const app = await renderShow()
    await playFirst(app, 200)
    await app.user.click(screen.getByRole('button', { name: /Change speed/ }))
    await app.user.click(screen.getByRole('switch', { name: 'Voice Boost' }))
    await waitFor(() => expect(app.audio.voiceBoost).toBe(true))

    // Web-view process terminated and reloaded beside live native audio.
    app.native.endPage()
    app.unmount()
    const reloaded = await launch(app.data, app.native, app.device)
    await waitFor(() => expect(reloaded.audio.voiceBoost).toBe(true))
    expect(reloaded.audio.loaded?.status).toBe('playing')
    await reloaded.user.click(within(miniPlayer()).getByRole('button', { name: new RegExp(first.title) }))
    expect(screen.getByRole('button', { name: /Change speed/ })).toHaveClass('speed-effects-active')
    await reloaded.user.click(screen.getByRole('button', { name: /Change speed/ }))
    expect(screen.getByRole('switch', { name: 'Voice Boost' })).toBeChecked()

    // Full app restart: fresh native audio receives the persisted setting automatically on launch.
    reloaded.unmount()
    const freshNative = new FakeNativeBridge()
    const relaunched = await launch(app.data, freshNative, app.device)
    await waitFor(() => expect(freshNative.audio.voiceBoost).toBe(true))
    expect(freshNative.audio.smartSpeed).toBe(false)
    expect(app.data.stateWrites().every((write) => !('voiceBoost' in write))).toBe(true)
    await playFirst(relaunched, 300)
    expect(screen.getByRole('button', { name: /Change speed/ })).toHaveClass('speed-effects-active')
  })

  it('tolerates unavailable localStorage cleanly', checks.withoutStorage)
  it('works on a preview episode with zero backend state writes', checks.preview)
  it('records a sanitized playback log line without leaking URLs when native setAudioEffects is refused', checks.refused)
  it('propagates Voice Boost state updates even while the page is hidden', checks.whileHidden)
})
