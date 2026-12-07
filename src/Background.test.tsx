import { act, render, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { App } from './App'
import { KEEP_PLACE_MS } from './keptPlace'
import { RETRY_DELAYS_MS, SETTLED_SECONDS, STALE_PAUSE_MS, STUCK_MS } from './player'
import type { Services } from './services'
import {
  FakeAudio,
  fakeAuth,
  type FakeDataApi,
  fakeDataApi,
  FakeDevice,
  fakeIphoneServices,
  FakeMediaSession,
  FakeNativeBridge,
  fakeWebServices,
} from './test/fakes'
import { playback, playTo } from './test/nativePlayback'
import { openLibrary, setIphoneVisibility } from './test/ui'

// What the app does while it is in the background (another app in front, or
// the phone locked), and when the listener comes back to it. iOS may suspend
// it there, drop its network, or close it outright and load it afresh later.

const owner = { email: 'owner@example.com', password: 'correct horse battery' }
const show = { title: 'The Example Show', artworkUrl: 'https://cdn.example.com/show/artwork.jpg' }
const first = {
  title: 'Episode 1: The Beginning',
  publishedAt: '2026-11-03T08:00:00.000Z',
  durationSeconds: 2700,
  enclosureUrl: 'https://media.example.com/show/ep1.mp3',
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
 * Opens the app on the device, as a launch of it would, in its own part of
 * the page: an app iOS closed gets no chance to tidy up, so tests of that
 * leave the earlier launch where it is rather than unmount it.
 */
async function launch(data: FakeDataApi, device: FakeDevice) {
  const audio = new FakeAudio()
  const mediaSession = new FakeMediaSession()
  return { audio, mediaSession, ...(await open(fakeWebServices({ auth: fakeAuth(owner), data, audio, mediaSession, device }), device)) }
}

/** The same, for the iPhone app. Native code starts from nothing, as iOS closed the app that came before. */
async function launchOnIphone(data: FakeDataApi, device: FakeDevice) {
  const native = new FakeNativeBridge()
  return { native, ...(await open(fakeIphoneServices({ auth: fakeAuth(owner), data, native, device }), device)) }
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

/** Launches the app and plays the episode to ten minutes in. */
async function launchAndPlay(data: FakeDataApi, device: FakeDevice) {
  const app = await launch(data, device)
  await app.openShow()
  await app.user.click(within(app.ui.getByRole('list', { name: 'Episodes' })).getByRole('button', { name: first.title }))
  act(() => app.audio.loadMetadata(2712))
  act(() => app.audio.progressTo(600))
  return app
}

/** The same, on the iPhone app. */
async function launchAndPlayOnIphone(data: FakeDataApi, device: FakeDevice) {
  const app = await launchOnIphone(data, device)
  await app.openShow()
  await app.user.click(within(app.ui.getByRole('list', { name: 'Episodes' })).getByRole('button', { name: first.title }))
  await playTo(app.native, 600, 2712)
  return app
}

/** The app goes to the background or comes back, and is told. */
function setVisibility(state: 'hidden' | 'visible') {
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: state })
  act(() => void document.dispatchEvent(new Event('visibilitychange')))
}

/** From here on, time passes only as the test says. */
function holdTime() {
  vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ['setTimeout', 'clearTimeout', 'Date'] })
}

const wait = (ms: number) => act(() => void vi.advanceTimersByTime(ms))

afterEach(() => {
  Reflect.deleteProperty(document, 'visibilityState')
  vi.useRealTimers()
})

describe('an episode paused while the app is in the background', () => {
  it('plays straight on after a long pause while its file is still loaded', async () => {
    const { data, device } = await setUp()
    const { audio, mediaSession } = await launchAndPlay(data, device)
    holdTime()
    setVisibility('hidden')
    act(() => mediaSession.press('pause'))

    wait(STALE_PAUSE_MS * 10)
    act(() => mediaSession.press('play'))

    expect(audio.loads).toBe(1)
    expect(audio.paused).toBe(false)
    expect(audio.currentTime).toBe(600)
    expect(mediaSession.playbackState).toBe('playing')
    expect(device.playbackLog.lines().join('\n')).not.toMatch(/loading afresh/)
  })

  it('plays on the file loaded at launch, though the app sat in the background a long while before it was played', async () => {
    const { data, device } = await setUp()
    const before = await launchAndPlay(data, device)
    await before.user.click(within(before.miniPlayer()).getByRole('button', { name: 'Pause' }))
    before.unmount()
    const { audio, mediaSession } = await launch(data, device)
    act(() => audio.loadMetadata(2712))
    holdTime()
    setVisibility('hidden')

    wait(STALE_PAUSE_MS * 10)
    act(() => mediaSession.press('play'))

    expect(audio.loads).toBe(1)
    expect(audio.paused).toBe(false)
    expect(audio.currentTime).toBe(600)
    expect(device.playbackLog.lines().join('\n')).not.toMatch(/loading afresh/)
  })

  it('is loaded afresh at the same place if, played on after a long pause, it has not moved four seconds later', async () => {
    const { data, device } = await setUp()
    const { audio, mediaSession } = await launchAndPlay(data, device)
    holdTime()
    setVisibility('hidden')
    act(() => mediaSession.press('pause'))
    wait(STALE_PAUSE_MS)
    act(() => mediaSession.press('play'))

    wait(STUCK_MS)

    expect(audio.loads).toBe(2)
    expect(audio.currentTime).toBe(600)
    expect(audio.paused).toBe(false)
    expect(device.playbackLog.lines().at(-1)).toMatch(/stuck at 600\.0: loading afresh/)
  })

  it('is loaded afresh if, played on by iOS itself after a long pause, it has not moved four seconds later', async () => {
    const { data, device } = await setUp()
    const { audio, mediaSession } = await launchAndPlay(data, device)
    holdTime()
    setVisibility('hidden')
    act(() => mediaSession.press('pause'))
    wait(STALE_PAUSE_MS)
    act(() => void audio.play())

    wait(STUCK_MS)

    expect(audio.loads).toBe(2)
    expect(audio.currentTime).toBe(600)
    expect(audio.paused).toBe(false)
  })

  it('is loaded afresh at the same place when played after a long pause once its file is gone, without waiting to see it stuck', async () => {
    const { data, device } = await setUp()
    const { audio, mediaSession } = await launchAndPlay(data, device)
    holdTime()
    setVisibility('hidden')
    act(() => mediaSession.press('pause'))

    wait(STALE_PAUSE_MS)
    act(() => audio.letGoOfData())
    act(() => mediaSession.press('play'))

    expect(audio.loads).toBe(2)
    expect(audio.src).toBe(first.enclosureUrl)
    expect(audio.currentTime).toBe(600)
    expect(audio.paused).toBe(false)
    expect(mediaSession.playbackState).toBe('playing')
    expect(device.playbackLog.lines().at(-1)).toMatch(/paused 60s in the background: loading afresh/)
  })

  it('plays straight on after a short pause, even once its file is gone', async () => {
    const { data, device } = await setUp()
    const { audio, mediaSession } = await launchAndPlay(data, device)
    holdTime()
    setVisibility('hidden')
    act(() => mediaSession.press('pause'))

    wait(STALE_PAUSE_MS - 1000)
    act(() => audio.letGoOfData())
    act(() => mediaSession.press('play'))

    expect(audio.loads).toBe(1)
    expect(audio.paused).toBe(false)
    expect(audio.currentTime).toBe(600)
  })

  it('counts from when the app was hidden, if it was paused before that', async () => {
    const { data, device } = await setUp()
    const { audio, mediaSession } = await launchAndPlay(data, device)
    holdTime()
    act(() => mediaSession.press('pause'))
    wait(STALE_PAUSE_MS)
    setVisibility('hidden')

    wait(STALE_PAUSE_MS - 1000)
    act(() => audio.letGoOfData())
    act(() => mediaSession.press('play'))
    expect(audio.loads).toBe(1)

    act(() => mediaSession.press('pause'))
    wait(STALE_PAUSE_MS)
    setVisibility('visible')
    act(() => audio.letGoOfData())
    act(() => mediaSession.press('play'))
    expect(audio.loads).toBe(2)
    expect(audio.currentTime).toBe(600)
  })
})

describe('an episode paused with the app in front', () => {
  it('plays straight on, however long the pause', async () => {
    const { data, device } = await setUp()
    const { audio, mediaSession } = await launchAndPlay(data, device)
    holdTime()
    act(() => mediaSession.press('pause'))

    wait(STALE_PAUSE_MS * 10)
    act(() => audio.letGoOfData())
    act(() => mediaSession.press('play'))

    expect(audio.loads).toBe(1)
    expect(audio.paused).toBe(false)
  })
})

describe('a file that fails while it is playing', () => {
  it('is tried again from the same place, with no word of failure', async () => {
    const { data, device } = await setUp()
    const app = await launchAndPlay(data, device)
    holdTime()

    act(() => app.audio.failToLoad())

    expect(app.ui.queryByRole('alert')).not.toBeInTheDocument()
    expect(within(app.miniPlayer()).getByRole('button', { name: 'Pause' })).toBeInTheDocument()
    expect(app.audio.loads).toBe(1)

    wait(RETRY_DELAYS_MS[0])

    expect(app.audio.loads).toBe(2)
    expect(app.audio.src).toBe(first.enclosureUrl)
    expect(app.audio.currentTime).toBe(600)
    expect(app.audio.paused).toBe(false)
    expect(device.playbackLog.lines().some((line) => /failed at 600\.0: trying again/.test(line))).toBe(true)
  })

  it('is shown as failed once every try has failed too', async () => {
    const { data, device } = await setUp()
    const app = await launchAndPlay(data, device)
    holdTime()

    act(() => app.audio.failToLoad())
    for (const delay of RETRY_DELAYS_MS) {
      expect(app.ui.queryByRole('alert')).not.toBeInTheDocument()
      wait(delay)
      act(() => app.audio.failToLoad())
    }

    expect(app.audio.loads).toBe(1 + RETRY_DELAYS_MS.length)
    expect(within(app.miniPlayer()).getByRole('alert')).toBeInTheDocument()
    expect(app.mediaSession.playbackState).toBe('paused')
    wait(RETRY_DELAYS_MS.at(-1)! * 10)
    expect(app.audio.loads).toBe(1 + RETRY_DELAYS_MS.length)
  })

  it('has the place it had got to saved before it is given up on', async () => {
    const { data, device, firstId } = await setUp()
    const app = await launchAndPlay(data, device)
    holdTime()
    for (let second = 1; second <= 5; second++) act(() => app.audio.progressTo(600 + second))

    act(() => app.audio.failToLoad())
    for (const delay of RETRY_DELAYS_MS) {
      wait(delay)
      act(() => app.audio.failToLoad())
    }

    await waitFor(() => expect(data.savedState(firstId)).toMatchObject({ positionSeconds: 605, played: false }))
  })

  it('gets every try again once it has played on', async () => {
    const { data, device } = await setUp()
    const app = await launchAndPlay(data, device)
    holdTime()
    act(() => app.audio.failToLoad())
    wait(RETRY_DELAYS_MS[0])
    act(() => app.audio.loadMetadata(2712))
    for (let second = 1; second <= SETTLED_SECONDS; second++) act(() => app.audio.progressTo(600 + second))
    act(() => app.audio.progressTo(630))

    for (const delay of RETRY_DELAYS_MS) {
      act(() => app.audio.failToLoad())
      wait(delay)
    }

    expect(app.audio.loads).toBe(2 + RETRY_DELAYS_MS.length)
    expect(app.ui.queryByRole('alert')).not.toBeInTheDocument()
    expect(app.audio.currentTime).toBe(630)
    expect(app.audio.paused).toBe(false)
  })

  it('gets no more tries for having played on a moment between failures', async () => {
    const { data, device } = await setUp()
    const app = await launchAndPlay(data, device)
    holdTime()

    act(() => app.audio.failToLoad())
    for (const delay of RETRY_DELAYS_MS) {
      wait(delay)
      act(() => app.audio.loadMetadata(2712))
      act(() => app.audio.progressTo(601))
      act(() => app.audio.failToLoad())
    }

    expect(app.audio.loads).toBe(1 + RETRY_DELAYS_MS.length)
    expect(within(app.miniPlayer()).getByRole('alert')).toBeInTheDocument()
  })

  it('is not tried again once the listener pauses it, until they play it', async () => {
    const { data, device } = await setUp()
    const app = await launchAndPlay(data, device)
    holdTime()
    act(() => app.audio.failToLoad())

    act(() => app.mediaSession.press('pause'))
    wait(RETRY_DELAYS_MS[0] * 10)

    expect(app.audio.loads).toBe(1)
    expect(app.mediaSession.playbackState).toBe('paused')

    act(() => app.mediaSession.press('play'))

    expect(app.audio.loads).toBe(2)
    expect(app.audio.currentTime).toBe(600)
    expect(app.audio.paused).toBe(false)
  })

  it('is tried at once when the network comes back', async () => {
    const { data, device } = await setUp()
    const app = await launchAndPlay(data, device)
    holdTime()
    act(() => app.audio.failToLoad())
    wait(RETRY_DELAYS_MS[0])
    act(() => app.audio.failToLoad())

    act(() => void window.dispatchEvent(new Event('online')))

    expect(app.audio.loads).toBe(3)
    expect(app.audio.currentTime).toBe(600)
    // The wait it cut short does not then try it a further time.
    wait(RETRY_DELAYS_MS[1])
    expect(app.audio.loads).toBe(3)
  })

  it('is tried at once when the listener comes back to the app', async () => {
    const { data, device } = await setUp()
    const app = await launchAndPlay(data, device)
    holdTime()
    setVisibility('hidden')
    act(() => app.audio.failToLoad())

    setVisibility('visible')

    expect(app.audio.loads).toBe(2)
    expect(app.audio.currentTime).toBe(600)
  })

  it('is tried again when play is pressed on the lock screen, after it has been shown as failed', async () => {
    const { data, device } = await setUp()
    const app = await launchAndPlay(data, device)
    holdTime()
    act(() => app.audio.failToLoad())
    for (const delay of RETRY_DELAYS_MS) {
      wait(delay)
      act(() => app.audio.failToLoad())
    }

    act(() => app.mediaSession.press('play'))

    expect(app.audio.loads).toBe(2 + RETRY_DELAYS_MS.length)
    expect(app.audio.currentTime).toBe(600)
    expect(app.audio.paused).toBe(false)
    expect(app.ui.queryByRole('alert')).not.toBeInTheDocument()
    expect(app.mediaSession.playbackState).toBe('playing')
  })
})

describe('a file that fails while it is paused', () => {
  it('shows no failure, and is loaded again at the same place when played', async () => {
    const { data, device } = await setUp()
    const app = await launchAndPlay(data, device)
    act(() => app.mediaSession.press('pause'))

    act(() => app.audio.failToLoad())

    expect(app.ui.queryByRole('alert')).not.toBeInTheDocument()
    expect(app.audio.loads).toBe(1)

    act(() => app.mediaSession.press('play'))

    expect(app.audio.loads).toBe(2)
    expect(app.audio.currentTime).toBe(600)
    expect(app.audio.paused).toBe(false)
  })
})

describe('while an episode plays with the app hidden', () => {
  it('tells the OS the position only when the OS would otherwise have it wrong', async () => {
    const { data, device } = await setUp()
    const { audio, mediaSession } = await launchAndPlay(data, device)
    holdTime()
    setVisibility('hidden')
    const told = mediaSession.positionUpdates

    // Ten seconds of playback, a tick every quarter of a second.
    for (let tick = 1; tick <= 40; tick++) {
      wait(250)
      act(() => audio.progressTo(600 + tick / 4))
    }
    expect(mediaSession.positionUpdates).toBe(told)

    act(() => mediaSession.press('seekforward'))

    expect(mediaSession.positionUpdates).toBe(told + 1)
    expect(mediaSession.positionState).toMatchObject({ position: 640 })
  })

  it('draws nothing of the position moving on, and catches up when shown again', async () => {
    const { data, device } = await setUp()
    const app = await launchAndPlay(data, device)
    await app.user.click(within(app.miniPlayer()).getByRole('button', { name: new RegExp(first.title) }))
    const seekBar = () => app.ui.getByRole('slider', { name: 'Seek' })
    expect(seekBar()).toHaveValue('600')

    setVisibility('hidden')
    act(() => app.audio.progressTo(900))
    expect(seekBar()).toHaveValue('600')

    setVisibility('visible')
    expect(seekBar()).toHaveValue('900')
  })

  it('still draws it pausing', async () => {
    const { data, device } = await setUp()
    const app = await launchAndPlay(data, device)
    setVisibility('hidden')

    act(() => app.mediaSession.press('pause'))

    expect(within(app.miniPlayer()).getByRole('button', { name: 'Play' })).toBeInTheDocument()
  })
})

describe('a pause nobody asked for', () => {
  it('is marked in the playback log, naming the episode', async () => {
    const { data, device, firstId } = await setUp()
    const { audio } = await launchAndPlay(data, device)
    setVisibility('hidden')

    act(() => audio.pause())

    expect(device.playbackLog.lines().at(-1)).toMatch(new RegExp(`player paused at 600\\.0: nobody asked ep=${firstId}$`))
    expect(device.playbackLog.lines().join('\n')).not.toContain('example.com')
  })

  it('is not taken for one the listener or the lock screen asked for', async () => {
    const { data, device } = await setUp()
    const { mediaSession, miniPlayer, user } = await launchAndPlay(data, device)

    await user.click(within(miniPlayer()).getByRole('button', { name: 'Pause' }))
    await user.click(within(miniPlayer()).getByRole('button', { name: 'Play' }))
    act(() => mediaSession.press('pause'))

    expect(device.playbackLog.lines().join('\n')).not.toMatch(/nobody asked/)
  })

  it('is not taken for the end of the episode', async () => {
    const { data, device } = await setUp()
    const { audio } = await launchAndPlay(data, device)

    act(() => audio.playToEnd())

    expect(device.playbackLog.lines().join('\n')).not.toMatch(/nobody asked/)
  })
})

describe('a pause with the app hidden', () => {
  it('pauses a file that had played, if nobody asked', async () => {
    const { data, device } = await setUp()
    const app = await launchAndPlay(data, device)
    setVisibility('hidden')

    act(() => app.audio.pause())

    expect(app.mediaSession.playbackState).toBe('paused')
    expect(within(app.miniPlayer()).getByRole('button', { name: 'Play' })).toBeInTheDocument()
    setVisibility('visible')
    expect(app.audio.paused).toBe(true)
  })

  it('pauses a file still loading, if nobody asked, and leaves it so when it can play and when the app shows', async () => {
    const { data, device } = await setUp()
    const app = await launch(data, device)
    await app.openShow()
    await app.user.click(within(app.ui.getByRole('list', { name: 'Episodes' })).getByRole('button', { name: first.title }))
    setVisibility('hidden')

    act(() => app.audio.pause())
    act(() => app.audio.canPlay())

    expect(app.audio.paused).toBe(true)
    expect(app.mediaSession.playbackState).toBe('paused')
    expect(within(app.miniPlayer()).getByRole('button', { name: 'Play' })).toBeInTheDocument()
    expect(device.playbackLog.lines().join('\n')).toMatch(/player paused at 0\.0: nobody asked ep=/)
    setVisibility('visible')
    expect(app.audio.paused).toBe(true)
    expect(app.mediaSession.playbackState).toBe('paused')
  })

  it('pauses a file still loading, if the listener asked', async () => {
    const { data, device } = await setUp()
    const app = await launch(data, device)
    await app.openShow()
    await app.user.click(within(app.ui.getByRole('list', { name: 'Episodes' })).getByRole('button', { name: first.title }))
    setVisibility('hidden')

    act(() => app.mediaSession.press('pause'))
    act(() => app.audio.canPlay())

    expect(app.audio.paused).toBe(true)
    expect(app.mediaSession.playbackState).toBe('paused')
    expect(device.playbackLog.lines().join('\n')).not.toMatch(/nobody asked/)
  })
})

describe('an app iOS closed while it played in the background', () => {
  /** Plays to ten minutes in, then on in the background to 10:05, where iOS closes the app. */
  async function playThenGetClosed(data: FakeDataApi, device: FakeDevice) {
    const app = await launchAndPlay(data, device)
    holdTime()
    setVisibility('hidden')
    wait(KEEP_PLACE_MS)
    act(() => app.audio.progressTo(605))
    Reflect.deleteProperty(document, 'visibilityState')
  }

  it('picks up, at the next launch, within seconds of where it was', async () => {
    const { data, device, firstId } = await setUp()
    await playThenGetClosed(data, device)
    // Going to the background saved the position; playing on there did not.
    expect(data.savedState(firstId)).toMatchObject({ positionSeconds: 600 })

    const app = await launch(data, device)

    await waitFor(() => expect(data.savedState(firstId)).toMatchObject({ positionSeconds: 605, played: false }))
    await app.user.click(within(app.miniPlayer()).getByRole('button', { name: 'Play' }))
    expect(app.audio.currentTime).toBe(605)
  })

  it('gives way to a place saved later on another device', async () => {
    const { data, device, podcastId, firstId } = await setUp()
    await playThenGetClosed(data, device)
    wait(60_000)
    await data.anotherDevice().saveEpisodeState(firstId, podcastId, { positionSeconds: 1200 }, new Date().toISOString())
    wait(60_000)

    const app = await launch(data, device)

    await waitFor(() => expect(within(app.miniPlayer()).getByRole('button', { name: 'Play' })).toBeInTheDocument())
    await act(async () => {})
    expect(data.savedState(firstId)).toMatchObject({ positionSeconds: 1200 })
    await app.user.click(within(app.miniPlayer()).getByRole('button', { name: 'Play' }))
    expect(app.audio.currentTime).toBe(1200)
  })

  it('keeps no place once the position has been saved since', async () => {
    const { data, device, firstId } = await setUp()
    const app = await launchAndPlay(data, device)
    holdTime()
    wait(KEEP_PLACE_MS)
    act(() => app.audio.progressTo(605))
    act(() => app.mediaSession.press('pause'))
    await waitFor(() => expect(data.savedState(firstId)).toMatchObject({ positionSeconds: 605 }))
    const writes = data.stateWrites().length

    await launch(data, device)

    expect(data.stateWrites()).toHaveLength(writes)
  })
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
    const before = await launch(data, device)
    await before.openShow()
    setVisibility('hidden')
    before.unmount()
    Reflect.deleteProperty(document, 'visibilityState')
    const earlier = device.playbackLog.lines().length

    await launch(data, device)

    const lines = device.playbackLog.lines().slice(earlier).filter((line) => line.includes(' screens '))
    expect(lines.map((line) => line.slice(19))).toEqual([expect.stringMatching(/^screens restored ep=/)])
  })

  it('says in the playback log that the screens were not restored, at a fresh start', async () => {
    const { data, device } = await setUp()

    await launch(data, device)

    expect(device.playbackLog.lines().map((line) => line.slice(19))).toContainEqual(expect.stringMatching(/^screens not restored ep=/))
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

    expect(await app.ui.findByRole('heading', { level: 1, name: 'Latest episodes' })).toBeInTheDocument()
  })

  it('opens on Latest if what was kept of the screen makes no sense', async () => {
    const { data, device } = await setUp()
    device.storage.set('view', JSON.stringify({ screen: { name: 'podcast' }, nowPlayingOpen: true }))

    const app = await launchOnIphone(data, device)

    expect(await app.ui.findByRole('heading', { level: 1, name: 'Latest episodes' })).toBeInTheDocument()
  })
})
