import { act, render, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { App } from './App'
import type { Services } from './services'
import { fakeAuth, type FakeDataApi, fakeDataApi, FakeDevice, fakeIphoneServices, FakeNativeBridge } from './test/fakes'
import { playback, playTo } from './test/nativePlayback'
import { openLibrary, plays, saveOn, setIphoneVisibility } from './test/ui'
import { owner, first, show, second } from './test/shows'

// What the app does while it is in the background (another app in front, or
// the phone locked), and when the listener comes back to it. iOS may suspend
// it there, drop its network, or close it outright and load it afresh later.

const third = {
  title: 'Episode 3: The Finale',
  publishedAt: '2026-11-17T08:00:00.000Z',
  durationSeconds: 1800,
  enclosureUrl: 'https://media.example.com/show/ep3.mp3',
}

/** A backend holding one show with one episode, and a device signed in to it. */
async function setUp() {
  const data = fakeDataApi()
  const podcastId = data.seedPodcast('https://feeds.example.com/show.xml', show)
  const [firstId] = data.ingest(podcastId, [first])
  await fakeAuth(owner).signIn(owner.email, owner.password)
  return { data, device: new FakeDevice(), podcastId, firstId }
}

/**
 * Opens the iPhone app on the device, as a launch of it would, in its own
 * part of the page: an app iOS closed gets no chance to tidy up, so tests of
 * that leave the earlier launch where it is rather than unmount it. Native
 * code starts from nothing, as iOS closed the app that came before.
 */
async function launchOnIphone(data: FakeDataApi, device: FakeDevice) {
  const native = new FakeNativeBridge()
  const services = fakeIphoneServices({ auth: fakeAuth(owner), data, native, device })
  return { native, log: services.device.playbackLog, ...(await open(services, device)) }
}

async function open(services: Services, device: FakeDevice) {
  const container = document.body.appendChild(document.createElement('div'))
  const { unmount } = render(<App services={services} />, { container })
  await waitFor(() => expect(container).not.toBeEmptyDOMElement())
  await act(async () => {})
  const ui = within(container)
  return {
    device,
    ui,
    user: userEvent.setup(),
    unmount,
    miniPlayer: () => ui.getByRole('region', { name: 'Mini player' }),
    async openShow() {
      await openLibrary(this.user, ui)
      await this.user.click(await ui.findByRole('button', { name: /The Example Show/ }))
      await ui.findByRole('list', { name: 'Episodes' })
    },
  }
}

/** Launches the iPhone app and plays the episode to ten minutes in. */
async function launchAndPlayOnIphone(data: FakeDataApi, device: FakeDevice) {
  const app = await launchOnIphone(data, device)
  await app.openShow()
  await app.user.click(within(app.ui.getByRole('list', { name: 'Episodes' })).getByRole('button', { name: plays(first.title) }))
  await playTo(app.native, 600, 2712)
  return app
}

afterEach(() => {
  Reflect.deleteProperty(document, 'visibilityState')
  vi.useRealTimers()
})

describe('an app iOS closed while it was in the background', () => {
  it('opens, when the listener comes back, on the screen they were on', async () => {
    const { data, device } = await setUp()
    const before = await launchOnIphone(data, device)
    await before.openShow()
    await setIphoneVisibility(before, 'hidden')
    before.unmount()
    Reflect.deleteProperty(document, 'visibilityState')

    const app = await launchOnIphone(data, device)

    expect(await app.ui.findByRole('heading', { level: 1, name: show.title })).toBeInTheDocument()
    expect(app.ui.queryByRole('heading', { level: 1, name: 'Library' })).not.toBeInTheDocument()
  })

  it('says in the playback log, once, that the screens were restored', async () => {
    const { data, device } = await setUp()
    const before = await launchOnIphone(data, device)
    await before.openShow()
    await setIphoneVisibility(before, 'hidden')
    before.unmount()
    Reflect.deleteProperty(document, 'visibilityState')
    const earlier = before.log.lines().length

    const { log } = await launchOnIphone(data, device)

    const lines = log.lines().slice(earlier).filter((line) => line.includes(' screens '))
    // The iPhone's log words it as the screens can tell it (`iphoneLog.ts`).
    expect(lines.map((line) => line.slice(19))).toEqual([expect.stringMatching(/^screens restored as they were left ep=/)])
  })

  it('opens on now playing, if that was open, with the episode ready to play', async () => {
    const { data, device } = await setUp()
    const before = await launchAndPlayOnIphone(data, device)
    await before.user.click(within(before.miniPlayer()).getByRole('button', { name: new RegExp(first.title) }))
    await act(async () => before.native.audio.useControl('pause'))
    await setIphoneVisibility(before, 'hidden')
    before.unmount()
    Reflect.deleteProperty(document, 'visibilityState')

    const app = await launchOnIphone(data, device)

    expect(await app.ui.findByRole('button', { name: 'Close now playing' })).toBeInTheDocument()
    expect(app.ui.getByRole('heading', { level: 1, name: first.title })).toBeInTheDocument()
    await app.user.click(app.ui.getByRole('button', { name: 'Play' }))
    expect(playback(app.native).position).toBe(600)
  })

  it('opens on Latest once it has been closed in plain sight', async () => {
    const { data, device } = await setUp()
    const before = await launchOnIphone(data, device)
    await before.openShow()
    await setIphoneVisibility(before, 'hidden')
    await setIphoneVisibility(before, 'visible')
    before.unmount()

    const app = await launchOnIphone(data, device)

    expect(await app.ui.findByRole('heading', { level: 1, name: 'Latest' })).toBeInTheDocument()
  })

  it('opens on Latest if what was kept of the screen makes no sense', async () => {
    const { data, device } = await setUp()
    device.library(owner).set('view', JSON.stringify({ screen: { name: 'podcast' }, nowPlayingOpen: true }))

    const app = await launchOnIphone(data, device)

    expect(await app.ui.findByRole('heading', { level: 1, name: 'Latest' })).toBeInTheDocument()
  })
})

describe('while an episode plays with the app hidden', () => {
  /**
   * Another device queues a second episode, which this app hears of while
   * hidden, and gives native code as its queue. Native code reports nothing to
   * a page in the background, but answers what it is asked with how it is now.
   */
  async function queueElsewhereWhileHidden(data: FakeDataApi, podcastId: string, secondId: string) {
    await saveOn(data.anotherDevice(), secondId, podcastId, { queueOrder: 1 })
  }

  it('draws nothing of the position moving on, and catches up when shown again', async () => {
    const { data, device, podcastId } = await setUp()
    const [secondId] = data.ingest(podcastId, [second])
    const app = await launchAndPlayOnIphone(data, device)
    await app.user.click(within(app.miniPlayer()).getByRole('button', { name: new RegExp(first.title) }))
    const seekBar = () => app.ui.getByRole('slider', { name: 'Seek' })
    expect(seekBar()).toHaveValue('600')

    await setIphoneVisibility(app, 'hidden')
    act(() => app.native.audio.playTo(900))
    await queueElsewhereWhileHidden(data, podcastId, secondId)
    expect(seekBar()).toHaveValue('600')

    await setIphoneVisibility(app, 'visible')
    expect(seekBar()).toHaveValue('900')
  })

  it('catches up when shown without a queue change or another native playback event', async () => {
    const { data, device } = await setUp()
    const app = await launchAndPlayOnIphone(data, device)
    await app.user.click(within(app.miniPlayer()).getByRole('button', { name: new RegExp(first.title) }))
    const seek = app.ui.getByRole('slider', { name: 'Seek' })
    await setIphoneVisibility(app, 'hidden')
    act(() => app.native.audio.playTo(900))
    expect(seek).toHaveValue('600')

    await setIphoneVisibility(app, 'visible')
    expect(seek).toHaveValue('900')
  })

  describe('shown again while a command it gave is still on its way to native code', () => {
    /**
     * Plays to ten minutes in, with now playing open, then hides the app. The
     * position moves on to fifteen minutes, which the app hears of but holds
     * back. Then a third episode is queued elsewhere, and the queue that the
     * app gives native code for it hasn't reached it when the app is shown
     * again. Native code plays on, but what it says names an earlier command,
     * so the app waits for the answer.
     */
    async function showWithQueueOnItsWay() {
      const { data, device, podcastId } = await setUp()
      const [secondId, thirdId] = data.ingest(podcastId, [second, third])
      const app = await launchAndPlayOnIphone(data, device)
      await app.user.click(within(app.miniPlayer()).getByRole('button', { name: new RegExp(first.title) }))
      const seekBar = () => app.ui.getByRole('slider', { name: 'Seek' })
      await setIphoneVisibility(app, 'hidden')
      act(() => app.native.audio.playTo(900))
      await queueElsewhereWhileHidden(data, podcastId, secondId)
      expect(seekBar()).toHaveValue('600')

      app.native.audio.holdCommands()
      await saveOn(data.anotherDevice(), thirdId, podcastId, { queueOrder: 2 })
      await setIphoneVisibility(app, 'visible')
      await playTo(app.native, 950)
      expect(seekBar()).not.toHaveValue('950')
      return { app, seekBar }
    }

    it('catches up once native code answers it', async () => {
      const { app, seekBar } = await showWithQueueOnItsWay()

      await act(async () => app.native.audio.releaseCommands())

      await waitFor(() => expect(seekBar()).toHaveValue('950'))
    })

    it('catches up if native code refuses it', async () => {
      const { app, seekBar } = await showWithQueueOnItsWay()

      app.native.audio.refuseNext('setQueue')
      await act(async () => app.native.audio.releaseCommands())

      await waitFor(() => expect(seekBar()).toHaveValue('950'))
    })
  })

  it('still draws it pausing', async () => {
    const { data, device, podcastId } = await setUp()
    const [secondId] = data.ingest(podcastId, [second])
    const app = await launchAndPlayOnIphone(data, device)
    await setIphoneVisibility(app, 'hidden')

    act(() => app.native.audio.useControl('pause'))
    await queueElsewhereWhileHidden(data, podcastId, secondId)

    expect(within(app.miniPlayer()).getByRole('button', { name: 'Play' })).toBeInTheDocument()
  })
})
