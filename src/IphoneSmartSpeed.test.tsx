import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { App } from './App'
import {
  fakeAuth,
  type FakeDataApi,
  fakeDataApi,
  FakeDevice,
  fakeIphoneServices,
  FakeNativeBridge,
} from './test/fakes'
import { playTo as playOnTo } from './test/nativePlayback'
import { episodeRow, openLibrary, openPreview, setIphoneVisibility } from './test/ui'

// Smart Speed on the iPhone app, over a fake of its native code.

const owner = { email: 'owner@example.com', password: 'correct horse battery' }
const show = { title: 'The Example Show', artworkUrl: 'https://cdn.example.com/show/artwork.jpg' }
const first = {
  title: 'Episode 1: The Beginning',
  publishedAt: '2026-11-03T08:00:00.000Z',
  durationSeconds: 2700,
  enclosureUrl: 'https://media.example.com/show/ep1.mp3',
}
const previewShow = {
  title: 'The History of Rome',
  author: 'Mike Duncan',
  artworkUrl: 'https://cdn.example.com/rome/artwork.jpg',
  feedUrl: 'https://feeds.example.com/history-of-rome.xml',
}
const previewEpisode = {
  title: 'Episode 1: In the Beginning',
  publishedAt: '2026-10-01T08:00:00.000Z',
  durationSeconds: 1800,
  enclosureUrl: 'https://media.example.com/rome/ep1.m4a',
}

async function launch(data: FakeDataApi, native = new FakeNativeBridge(), device = new FakeDevice()) {
  const services = fakeIphoneServices({ auth: fakeAuth(owner), data, native, device })
  const { unmount } = render(<App services={services} />)
  const user = userEvent.setup()
  await openLibrary(user)
  const podcasts = await screen.findByRole('list', { name: 'Podcasts' })
  await user.click(within(podcasts).getByRole('button', { name: /The Example Show/ }))
  await screen.findByRole('list', { name: 'Episodes' })
  return { data, native, audio: native.audio, player: services.player, log: services.device.playbackLog, device, user, unmount }
}

async function renderShow() {
  const data = fakeDataApi()
  data.ingest(data.seedPodcast('https://feeds.example.com/show.xml', show), [first])
  await fakeAuth(owner).signIn(owner.email, owner.password)
  return launch(data)
}

const miniPlayer = () => screen.getByRole('region', { name: 'Mini player' })

async function playFirst(app: Awaited<ReturnType<typeof renderShow>>, position = 120) {
  const list = screen.getByRole('list', { name: 'Episodes' })
  await app.user.click(within(list).getByRole('button', { name: first.title }))
  await playOnTo(app, position, 2700)
  await app.user.click(within(miniPlayer()).getByRole('button', { name: new RegExp(first.title) }))
}

afterEach(() => {
  vi.restoreAllMocks()
  Reflect.deleteProperty(document, 'visibilityState')
})

describe('Smart Speed on the iPhone app', () => {
  it('defaults to off inside the speed panel, toggles live while playing without pausing or reloading, and marks the speed button active', async () => {
    const app = await renderShow()
    await playFirst(app)

    const speedButton = screen.getByRole('button', { name: /Change speed/ })
    expect(speedButton).toHaveTextContent('1.00×')
    expect(speedButton).not.toHaveClass('speed-effects-active')
    expect(screen.queryByRole('switch', { name: 'Smart Speed' })).not.toBeInTheDocument()
    expect(app.audio.voiceBoost).toBe(false)
    expect(app.audio.smartSpeed).toBe(false)

    await app.user.click(speedButton)
    const toggle = screen.getByRole('switch', { name: 'Smart Speed' })
    expect(toggle).not.toBeChecked()

    await app.user.click(toggle)
    expect(toggle).toBeChecked()
    await waitFor(() => expect(app.audio.smartSpeed).toBe(true))
    expect(app.audio.voiceBoost).toBe(false)
    expect(app.audio.loaded?.status).toBe('playing')
    expect(app.audio.calls.filter((call) => call === 'load')).toHaveLength(1)
    expect(app.audio.calls.filter((call) => call === 'pause')).toHaveLength(0)

    const openSpeedButton = screen.getByRole('button', { name: /Hide speed/ })
    expect(openSpeedButton).toHaveTextContent('1.00×')
    expect(openSpeedButton).toHaveClass('speed-effects-active')
    expect(openSpeedButton).toHaveAccessibleName(/Smart Speed on/)

    await app.user.click(toggle)
    expect(toggle).not.toBeChecked()
    await waitFor(() => expect(app.audio.smartSpeed).toBe(false))
    expect(openSpeedButton).not.toHaveClass('speed-effects-active')
    expect(openSpeedButton).not.toHaveAccessibleName(/Smart Speed on/)
  })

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

  it('toggles while paused without starting playback, and stays active on resume', async () => {
    const app = await renderShow()
    await playFirst(app)

    await app.user.click(screen.getByRole('button', { name: 'Pause' }))
    await waitFor(() => expect(app.audio.loaded?.status).toBe('paused'))

    await app.user.click(screen.getByRole('button', { name: /Change speed/ }))
    const toggle = screen.getByRole('switch', { name: 'Smart Speed' })
    await app.user.click(toggle)

    expect(toggle).toBeChecked()
    await waitFor(() => expect(app.audio.smartSpeed).toBe(true))
    expect(app.audio.loaded?.status).toBe('paused')
    expect(screen.getByRole('button', { name: 'Play' })).toBeInTheDocument()

    await app.user.click(screen.getByRole('button', { name: 'Play' }))
    await waitFor(() => expect(app.audio.loaded?.status).toBe('waiting'))
    expect(app.audio.smartSpeed).toBe(true)
  })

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
    const relaunched = await launch(app.data, freshNative)
    await waitFor(() => {
      expect(freshNative.audio.voiceBoost).toBe(true)
      expect(freshNative.audio.smartSpeed).toBe(true)
    })
    expect(app.data.stateWrites().every((write) => !('smartSpeed' in write) && !('voiceBoost' in write))).toBe(true)
    await playFirst(relaunched, 300)
    expect(screen.getByRole('button', { name: /Change speed/ })).toHaveClass('speed-effects-active')
  })

  it('tolerates unavailable localStorage cleanly', async () => {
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
    await openLibrary(user)
    const podcasts = await screen.findByRole('list', { name: 'Podcasts' })
    await user.click(within(podcasts).getByRole('button', { name: /The Example Show/ }))
    await screen.findByRole('list', { name: 'Episodes' })

    const list = screen.getByRole('list', { name: 'Episodes' })
    await user.click(within(list).getByRole('button', { name: first.title }))
    await user.click(within(miniPlayer()).getByRole('button', { name: new RegExp(first.title) }))
    await user.click(screen.getByRole('button', { name: /Change speed/ }))
    const toggle = screen.getByRole('switch', { name: 'Smart Speed' })
    expect(toggle).not.toBeChecked()

    await user.click(toggle)
    expect(toggle).toBeChecked()
    await waitFor(() => expect(native.audio.smartSpeed).toBe(true))
  })

  it('works on a preview episode with zero backend state writes', async () => {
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
    await waitFor(() => expect(native.audio.loaded?.episode.id).toBe(previewEp.id))
    act(() => native.audio.playTo(45, 1800))

    await user.click(within(miniPlayer()).getByRole('button', { name: new RegExp(previewEpisode.title) }))
    const changesBefore = native.changes.stored.length
    await user.click(screen.getByRole('button', { name: /Change speed/ }))
    await user.click(screen.getByRole('switch', { name: 'Smart Speed' }))

    await waitFor(() => expect(native.audio.smartSpeed).toBe(true))
    expect(screen.getByRole('button', { name: /Hide speed/ })).toHaveClass('speed-effects-active')
    expect(data.stateWrites()).toEqual([])
    expect(native.changes.stored.length).toBe(changesBefore)
    expect(device.storage.get('lastEpisode')).toBeNull()
  })

  it('records a sanitized playback log line without leaking URLs when native setAudioEffects is refused', async () => {
    const app = await renderShow()
    await playFirst(app)
    await app.user.click(screen.getByRole('button', { name: /Change speed/ }))

    app.audio.refuseNext('setAudioEffects')
    await app.user.click(screen.getByRole('switch', { name: 'Smart Speed' }))

    await waitFor(() => {
      const log = app.log.lines().join('\n')
      expect(log).toContain('native setAudioEffects not done: UNAVAILABLE')
      expect(log).not.toContain('media.example.com')
    })
    expect(app.audio.loaded?.status).toBe('playing')
  })

  it('propagates Smart Speed state updates even while the page is hidden', async () => {
    const app = await renderShow()
    await playFirst(app)
    await app.user.click(screen.getByRole('button', { name: /Change speed/ }))

    await setIphoneVisibility(app, 'hidden')
    act(() => app.player.setSmartSpeed(true))
    expect(screen.getByRole('switch', { name: 'Smart Speed' })).toBeChecked()
  })
})
