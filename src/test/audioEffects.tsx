import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, vi } from 'vitest'
import { App } from '../App'
import {
  fakeAuth,
  type FakeDataApi,
  fakeDataApi,
  FakeDevice,
  fakeIphoneServices,
  FakeNativeBridge,
} from './fakes'
import { playTo as playOnTo } from './nativePlayback'
import { episodeRow, miniPlayer, openExampleShow, openPreview, setIphoneVisibility } from './ui'
import { owner, first, show, rome as previewShow } from './shows'

const previewEpisode = {
  title: 'Episode 1: In the Beginning',
  publishedAt: '2026-10-01T08:00:00.000Z',
  durationSeconds: 1800,
  enclosureUrl: 'https://media.example.com/rome/ep1.m4a',
}

export async function launch(data: FakeDataApi, native = new FakeNativeBridge(), device = new FakeDevice()) {
  const services = fakeIphoneServices({ auth: fakeAuth(owner), data, native, device })
  const { unmount } = render(<App services={services} />)
  const user = userEvent.setup()
  await openExampleShow(user)
  return { data, native, audio: native.audio, player: services.player, log: services.device.playbackLog, device, user, unmount }
}

export async function renderShow() {
  const data = fakeDataApi()
  data.ingest(data.seedPodcast('https://feeds.example.com/show.xml', show), [first])
  await fakeAuth(owner).signIn(owner.email, owner.password)
  return launch(data)
}

export async function playFirst(app: Awaited<ReturnType<typeof renderShow>>, position = 120) {
  const list = screen.getByRole('list', { name: 'Episodes' })
  await app.user.click(within(list).getByRole('button', { name: first.title }))
  await playOnTo(app, position, 2700)
  await app.user.click(within(miniPlayer()).getByRole('button', { name: new RegExp(first.title) }))
}

afterEach(() => {
  vi.restoreAllMocks()
  Reflect.deleteProperty(document, 'visibilityState')
})

/** Both effects must work independently in all the same player states. */
export function audioEffectChecks(name: 'Voice Boost' | 'Smart Speed') {
  const field = name === 'Voice Boost' ? 'voiceBoost' : 'smartSpeed'
  const other = field === 'voiceBoost' ? 'smartSpeed' : 'voiceBoost'
  const enable = field === 'voiceBoost' ? 'setVoiceBoost' : 'setSmartSpeed'

  async function whilePlaying() {
    const app = await renderShow()
    await playFirst(app)

    const speedButton = screen.getByRole('button', { name: /Change speed/ })
    expect(speedButton).toHaveTextContent('1.00×')
    expect(speedButton).not.toHaveClass('speed-effects-active')
    expect(screen.queryByRole('switch', { name })).not.toBeInTheDocument()
    expect(app.audio[field]).toBe(false)
    expect(app.audio[other]).toBe(false)

    await app.user.click(speedButton)
    const toggle = screen.getByRole('switch', { name })
    expect(toggle).not.toBeChecked()

    await app.user.click(toggle)
    expect(toggle).toBeChecked()
    await waitFor(() => expect(app.audio[field]).toBe(true))
    expect(app.audio[other]).toBe(false)
    expect(app.audio.loaded?.status).toBe('playing')
    expect(app.audio.calls.filter((call) => call === 'load')).toHaveLength(1)
    expect(app.audio.calls.filter((call) => call === 'pause')).toHaveLength(0)

    const openSpeedButton = screen.getByRole('button', { name: /Hide speed/ })
    expect(openSpeedButton).toHaveTextContent('1.00×')
    expect(openSpeedButton).toHaveClass('speed-effects-active')
    expect(openSpeedButton).toHaveAccessibleName(new RegExp(`${name} on`))

    await app.user.click(toggle)
    expect(toggle).not.toBeChecked()
    await waitFor(() => expect(app.audio[field]).toBe(false))
    expect(openSpeedButton).not.toHaveClass('speed-effects-active')
    expect(openSpeedButton).not.toHaveAccessibleName(new RegExp(`${name} on`))
  }

  async function whilePaused() {
    const app = await renderShow()
    await playFirst(app)

    await app.user.click(screen.getByRole('button', { name: 'Pause' }))
    await waitFor(() => expect(app.audio.loaded?.status).toBe('paused'))

    await app.user.click(screen.getByRole('button', { name: /Change speed/ }))
    const toggle = screen.getByRole('switch', { name })
    await app.user.click(toggle)

    expect(toggle).toBeChecked()
    await waitFor(() => expect(app.audio[field]).toBe(true))
    expect(app.audio.loaded?.status).toBe('paused')
    expect(screen.getByRole('button', { name: 'Play' })).toBeInTheDocument()

    await app.user.click(screen.getByRole('button', { name: 'Play' }))
    await waitFor(() => expect(app.audio.loaded?.status).toBe('waiting'))
    expect(app.audio[field]).toBe(true)
  }

  async function withoutStorage() {
    const data = fakeDataApi()
    data.ingest(data.seedPodcast('https://feeds.example.com/show.xml', show), [first])
    const device = new FakeDevice()
    await fakeAuth(owner, { device }).signIn(owner.email, owner.password)

    const realGet = Storage.prototype.getItem
    const realSet = Storage.prototype.setItem
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(function (this: Storage, key: string) {
      if (key.startsWith('tincan.')) throw new DOMException('Blocked', 'SecurityError')
      return realGet.call(this, key)
    })
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, key: string, value: string) {
      if (key.startsWith('tincan.')) throw new DOMException('Blocked', 'QuotaExceededError')
      return realSet.call(this, key, value)
    })

    const native = new FakeNativeBridge()
    const services = fakeIphoneServices({ auth: fakeAuth(owner, { device }), data, native, device })
    render(<App services={services} />)
    const user = userEvent.setup()
    await openExampleShow(user)

    const list = screen.getByRole('list', { name: 'Episodes' })
    await user.click(within(list).getByRole('button', { name: first.title }))
    await user.click(within(miniPlayer()).getByRole('button', { name: new RegExp(first.title) }))
    await user.click(screen.getByRole('button', { name: /Change speed/ }))
    const toggle = screen.getByRole('switch', { name })
    expect(toggle).not.toBeChecked()

    await user.click(toggle)
    expect(toggle).toBeChecked()
    await waitFor(() => expect(native.audio[field]).toBe(true))
  }

  async function preview() {
    const data = fakeDataApi()
    data.listInDirectory(previewShow)
    const [previewEp] = data.publishPreview(previewShow.feedUrl, {
      title: previewShow.title,
      author: previewShow.author,
      artworkUrl: previewShow.artworkUrl,
      episodes: [previewEpisode],
    })
    const auth = fakeAuth(owner)
    await auth.signIn(owner.email, owner.password)
    const native = new FakeNativeBridge()
    const device = new FakeDevice()
    const services = fakeIphoneServices({ auth, data, native, device })
    render(<App services={services} />)
    const user = userEvent.setup()
    await screen.findByRole('navigation', { name: 'Sections' })

    await openPreview(user, previewShow.title)
    await user.click(within(episodeRow(previewEpisode.title)).getByRole('button', { name: previewEpisode.title }))
    await waitFor(() => expect(native.audio.loaded?.episode?.id).toBe(previewEp.id))
    act(() => native.audio.playTo(45, 1800))

    await user.click(within(miniPlayer()).getByRole('button', { name: new RegExp(previewEpisode.title) }))
    const changesBefore = native.changes.stored.length
    await user.click(screen.getByRole('button', { name: /Change speed/ }))
    await user.click(screen.getByRole('switch', { name }))

    await waitFor(() => expect(native.audio[field]).toBe(true))
    expect(screen.getByRole('button', { name: /Hide speed/ })).toHaveClass('speed-effects-active')
    expect(data.stateWrites()).toEqual([])
    expect(native.changes.stored.length).toBe(changesBefore)
    expect(device.storage.get('lastEpisode')).toBeNull()
  }

  async function refused() {
    const app = await renderShow()
    await playFirst(app)
    await app.user.click(screen.getByRole('button', { name: /Change speed/ }))

    app.audio.refuseNext('setAudioEffects')
    await app.user.click(screen.getByRole('switch', { name }))

    await waitFor(() => {
      const log = app.log.lines().join('\n')
      expect(log).toContain('native setAudioEffects not done: UNAVAILABLE')
      expect(log).not.toContain('media.example.com')
    })
    expect(app.audio.loaded?.status).toBe('playing')
  }

  async function whileHidden() {
    const app = await renderShow()
    await playFirst(app)
    await app.user.click(screen.getByRole('button', { name: /Change speed/ }))

    await setIphoneVisibility(app, 'hidden')
    act(() => app.player[enable](true))
    expect(screen.getByRole('switch', { name })).toBeChecked()
  }

  return { whilePlaying, whilePaused, withoutStorage, preview, refused, whileHidden }
}
