import { screen, waitFor, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { audioEffectChecks, launch, playFirst, renderShow } from './test/audioEffects'
import { FakeNativeBridge } from './test/fakes'
import { first } from './test/shows'
import { miniPlayer } from './test/ui'

describe('Smart Speed on the iPhone app', () => {
  const checks = audioEffectChecks('Smart Speed')

  it('defaults to off inside the speed panel, toggles live while playing without pausing or reloading, and marks the speed button active', checks.whilePlaying)
  it('toggles independently alongside Voice Boost across all four combinations', async () => {
    const app = await renderShow()
    await playFirst(app)

    await app.user.click(screen.getByRole('button', { name: /Change speed/ }))
    const speedButton = screen.getByRole('button', { name: /Hide speed/ })
    const voiceBoost = screen.getByRole('switch', { name: 'Voice Boost' })
    const smartSpeed = screen.getByRole('switch', { name: 'Smart Speed' })

    // (false, false)
    expect(voiceBoost).not.toBeChecked()
    expect(smartSpeed).not.toBeChecked()
    expect(app.audio.voiceBoost).toBe(false)
    expect(app.audio.smartSpeed).toBe(false)
    expect(speedButton).not.toHaveClass('speed-effects-active')

    // (true, false)
    await app.user.click(voiceBoost)
    expect(voiceBoost).toBeChecked()
    expect(smartSpeed).not.toBeChecked()
    await waitFor(() => expect(app.audio.voiceBoost).toBe(true))
    expect(app.audio.smartSpeed).toBe(false)
    expect(speedButton).toHaveClass('speed-effects-active')
    expect(speedButton).toHaveAccessibleName(/Voice Boost on/)
    expect(speedButton).not.toHaveAccessibleName(/Smart Speed/)

    // (true, true)
    await app.user.click(smartSpeed)
    expect(voiceBoost).toBeChecked()
    expect(smartSpeed).toBeChecked()
    await waitFor(() => expect(app.audio.smartSpeed).toBe(true))
    expect(app.audio.voiceBoost).toBe(true)
    expect(speedButton).toHaveClass('speed-effects-active')
    expect(speedButton).toHaveAccessibleName(/Voice Boost and Smart Speed on/)

    // (false, true)
    await app.user.click(voiceBoost)
    expect(voiceBoost).not.toBeChecked()
    expect(smartSpeed).toBeChecked()
    await waitFor(() => expect(app.audio.voiceBoost).toBe(false))
    expect(app.audio.smartSpeed).toBe(true)
    expect(speedButton).toHaveClass('speed-effects-active')
    expect(speedButton).toHaveAccessibleName(/Smart Speed on/)
    expect(speedButton).not.toHaveAccessibleName(/Voice Boost/)

    // Back to (false, false)
    await app.user.click(smartSpeed)
    expect(voiceBoost).not.toBeChecked()
    expect(smartSpeed).not.toBeChecked()
    await waitFor(() => expect(app.audio.smartSpeed).toBe(false))
    expect(app.audio.voiceBoost).toBe(false)
    expect(speedButton).not.toHaveClass('speed-effects-active')
    expect(speedButton).toHaveTextContent('1.00×')
  })

  it('toggles while paused without starting playback, and stays active on resume', checks.whilePaused)
  it('persists across full app relaunch, syncs both effects to native audio on launch, and survives web-view reload while playing', async () => {
    const app = await renderShow()
    await playFirst(app, 200)
    await app.user.click(screen.getByRole('button', { name: /Change speed/ }))
    await app.user.click(screen.getByRole('switch', { name: 'Voice Boost' }))
    await app.user.click(screen.getByRole('switch', { name: 'Smart Speed' }))
    await waitFor(() => {
      expect(app.audio.voiceBoost).toBe(true)
      expect(app.audio.smartSpeed).toBe(true)
    })

    // Web-view process terminated and reloaded beside live native audio.
    app.native.endPage()
    app.unmount()
    const reloaded = await launch(app.data, app.native, app.device)
    await waitFor(() => {
      expect(reloaded.audio.voiceBoost).toBe(true)
      expect(reloaded.audio.smartSpeed).toBe(true)
    })
    expect(reloaded.audio.loaded?.status).toBe('playing')
    await reloaded.user.click(within(miniPlayer()).getByRole('button', { name: new RegExp(first.title) }))
    expect(screen.getByRole('button', { name: /Change speed/ })).toHaveClass('speed-effects-active')
    await reloaded.user.click(screen.getByRole('button', { name: /Change speed/ }))
    expect(screen.getByRole('switch', { name: 'Voice Boost' })).toBeChecked()
    expect(screen.getByRole('switch', { name: 'Smart Speed' })).toBeChecked()

    // Full app restart: fresh native audio receives persisted settings automatically on launch.
    reloaded.unmount()
    const freshNative = new FakeNativeBridge()
    const relaunched = await launch(app.data, freshNative, app.device)
    await waitFor(() => {
      expect(freshNative.audio.voiceBoost).toBe(true)
      expect(freshNative.audio.smartSpeed).toBe(true)
    })
    expect(app.data.stateWrites().every((write) => !('smartSpeed' in write) && !('voiceBoost' in write))).toBe(true)
    await playFirst(relaunched, 300)
    expect(screen.getByRole('button', { name: /Change speed/ })).toHaveClass('speed-effects-active')
  })

  it('tolerates unavailable localStorage cleanly', checks.withoutStorage)
  it('works on a preview episode with zero backend state writes', checks.preview)
  it('records a sanitized playback log line without leaking URLs when native setAudioEffects is refused', checks.refused)
  it('propagates Smart Speed state updates even while the page is hidden', checks.whileHidden)
})
