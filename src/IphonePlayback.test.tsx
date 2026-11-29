import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { App } from './App'
import { PLAY_ON_GRACE_MS, SAVE_INTERVAL_MS } from './player'
import {
  fakeAuth,
  type FakeDataApi,
  fakeDataApi,
  FakeDevice,
  fakeIphoneServices,
  FakeNativeBridge,
} from './test/fakes'
import { chooseAction, chooseLibraryAction, openLibrary } from './test/ui'

// The iPhone app, over a fake of its native code.

const owner = { email: 'owner@example.com', password: 'correct horse battery' }
const show = { title: 'The Example Show', artworkUrl: 'https://cdn.example.com/show/artwork.jpg' }
const first = {
  title: 'Episode 1: The Beginning',
  publishedAt: '2026-11-03T08:00:00.000Z',
  durationSeconds: 2700,
  enclosureUrl: 'https://media.example.com/show/ep1.mp3',
}
const second = {
  title: 'Episode 2: The Sequel',
  publishedAt: '2026-11-10T08:00:00.000Z',
  durationSeconds: 3723,
  enclosureUrl: 'https://media.example.com/show/ep2.mp3',
}
const third = {
  title: 'Episode 3: In the Clear',
  publishedAt: '2026-11-17T08:00:00.000Z',
  durationSeconds: 60,
  enclosureUrl: 'http://media.example.com/show/ep3.mp3',
}

type User = ReturnType<typeof userEvent.setup>

async function renderShow() {
  const data = fakeDataApi()
  data.ingest(data.seedPodcast('https://feeds.example.com/show.xml', show), [first, second, third])
  await fakeAuth(owner).signIn(owner.email, owner.password)
  return { data, ...(await launch(data)) }
}

/** Launches the app, or loads its page again, and opens the show from the library. */
async function launch(data: FakeDataApi, native = new FakeNativeBridge(), device = new FakeDevice()) {
  const services = fakeIphoneServices({ auth: fakeAuth(owner), data, native, device })
  const { unmount } = render(<App services={services} />)
  const user = userEvent.setup()
  await openShow(user)
  return { native, audio: native.audio, player: services.player, device, user, unmount }
}

async function openShow(user: User) {
  await openLibrary(user)
  // The mini player names the show too.
  const podcasts = await screen.findByRole('list', { name: 'Podcasts' })
  await user.click(within(podcasts).getByRole('button', { name: /The Example Show/ }))
  await screen.findByRole('list', { name: 'Episodes' })
}

/** Taps the episode in the show's list, as opposed to the mini player. */
async function tap(user: User, title: string) {
  const list = screen.getByRole('list', { name: 'Episodes' })
  await user.click(within(list).getByRole('button', { name: title }))
}

const miniPlayer = () => screen.getByRole('region', { name: 'Mini player' })

describe('streaming an episode through native audio', () => {
  it('starts when the episode is tapped', async () => {
    const { audio, user } = await renderShow()
    expect(screen.queryByRole('region', { name: 'Mini player' })).not.toBeInTheDocument()

    await tap(user, first.title)

    expect(audio.loaded).toMatchObject({
      episode: { title: first.title, enclosureUrl: first.enclosureUrl, podcastTitle: show.title },
      status: 'waiting',
      position: 0,
    })
    expect(miniPlayer()).toHaveTextContent(first.title)
    expect(within(miniPlayer()).getByRole('button', { name: 'Pause' })).toBeInTheDocument()
  })
})

/** Taps the episode, which then plays on to this position with its file's length known. */
async function playTo(app: Awaited<ReturnType<typeof renderShow>>, position: number, duration = 2712) {
  await tap(app.user, first.title)
  await act(async () => app.audio.playTo(position, duration))
}

async function openNowPlaying(user: User, title = first.title) {
  await user.click(within(miniPlayer()).getByRole('button', { name: new RegExp(title) }))
}

const press = (user: User, name: string) => user.click(screen.getByRole('button', { name }))
const showsLoading = () => screen.queryAllByRole('status').some((status) => status.textContent === 'Loading')

describe('the controls', () => {
  it('pause and play native audio, and show it at once', async () => {
    const app = await renderShow()
    await playTo(app, 750)

    await press(app.user, 'Pause')
    expect(app.audio.loaded).toMatchObject({ status: 'paused', position: 750 })
    expect(screen.getByRole('button', { name: 'Play' })).toBeInTheDocument()

    await press(app.user, 'Play')
    expect(app.audio.loaded).toMatchObject({ status: 'waiting', position: 750 })
    expect(screen.getByRole('button', { name: 'Pause' })).toBeInTheDocument()
    expect(app.audio.calls.filter((call) => call === 'load')).toHaveLength(1)
  })

  it('seek, and skip by the chosen intervals without passing either end', async () => {
    const app = await renderShow()
    await playTo(app, 750)
    await openNowPlaying(app.user)

    fireEvent.change(screen.getByRole('slider', { name: 'Seek' }), { target: { value: '1800' } })
    expect(screen.getByText('30:00')).toBeInTheDocument()
    await waitFor(() => expect(app.audio.loaded?.position).toBe(1800))

    await press(app.user, 'Skip back 15 seconds')
    expect(app.audio.loaded?.position).toBe(1785)
    await press(app.user, 'Skip forward 30 seconds')
    expect(app.audio.loaded?.position).toBe(1815)

    await act(async () => app.audio.playTo(5))
    await press(app.user, 'Skip back 15 seconds')
    expect(app.audio.loaded?.position).toBe(0)
    await act(async () => app.audio.playTo(2700))
    await press(app.user, 'Skip forward 30 seconds')
    expect(app.audio.loaded?.position).toBe(2712)
  })

  it('change the speed at once, keep it for the next episode, and remember it and the skips at the next launch', async () => {
    const app = await renderShow()
    await playTo(app, 750)
    await openNowPlaying(app.user)
    await app.user.click(screen.getByRole('button', { name: /Change speed/ }))

    fireEvent.change(screen.getByRole('slider', { name: 'Playback speed' }), { target: { value: '3' } })
    await waitFor(() => expect(app.audio.speed).toBe(3))
    fireEvent.change(screen.getByRole('slider', { name: 'Playback speed' }), { target: { value: '0.5' } })
    await waitFor(() => expect(app.audio.speed).toBe(0.5))
    expect(screen.getByText('0.50×')).toBeInTheDocument()
    localStorage.setItem('tincan.skipSeconds', JSON.stringify({ back: 10, forward: 45 }))
    app.unmount()

    // The phone has been restarted, so native code starts again from nothing.
    const next = await launch(app.data)
    await playTo({ ...next, data: app.data }, 100)
    await openNowPlaying(next.user)
    expect(next.audio.speed).toBe(0.5)
    expect(screen.getByText('0.50×')).toBeInTheDocument()
    await press(next.user, 'Skip forward 45 seconds')
    expect(next.audio.loaded?.position).toBe(145)
  })

  it('are not undone by a report from before them', async () => {
    const app = await renderShow()
    await playTo(app, 750)

    await press(app.user, 'Pause')
    await act(async () => app.audio.reportLate({ status: 'playing', position: 751 }))

    expect(screen.getByRole('button', { name: 'Play' })).toBeInTheDocument()
    expect(app.data.stateWrites()).toEqual([{ positionSeconds: 750 }])
  })

  it('show what native audio is really doing when it does not do as asked', async () => {
    const app = await renderShow()
    await playTo(app, 750)

    app.audio.refuseNext('pause')
    await press(app.user, 'Pause')

    expect(await screen.findByRole('button', { name: 'Pause' })).toBeInTheDocument()
    expect(app.device.playbackLog.lines().join('\n')).toContain('native pause not done')
    // It is still heard from after that.
    await act(async () => app.audio.pauseByItself(760))
    expect(screen.getByRole('button', { name: 'Play' })).toBeInTheDocument()
  })
})

describe('an episode that native audio does not load', () => {
  it('gives way to the one still playing, whose place is never saved as its own', async () => {
    const app = await renderShow()
    await playTo(app, 750)
    const firstId = app.audio.loaded!.episode.id

    app.audio.refuseNext('load')
    await tap(app.user, second.title)
    await waitFor(() => expect(miniPlayer()).toHaveTextContent(first.title))
    await act(async () => app.audio.playTo(800))
    await press(app.user, 'Pause')

    expect(app.data.savedState(firstId)).toMatchObject({ positionSeconds: 800 })
    expect(app.data.stateWrites().map((write) => write.positionSeconds)).toEqual([750, 800])
  })
})

describe('what the screens show', () => {
  afterEach(() => void vi.useRealTimers())

  it('is loading until sound comes out, then the position and the file’s own length', async () => {
    const { audio, user } = await renderShow()
    await tap(user, first.title)
    await openNowPlaying(user)
    expect(showsLoading()).toBe(true)
    expect(screen.getByText('45:00')).toBeInTheDocument()

    await act(async () => audio.playTo(1, 2712))

    expect(showsLoading()).toBe(false)
    expect(screen.getByText('45:12')).toBeInTheDocument()
    expect(screen.getByRole('slider', { name: 'Seek' })).toHaveValue('1')
  })

  it('is loading again only once an episode that had played has been silent for a while', async () => {
    const app = await renderShow()
    await playTo(app, 750)
    vi.useFakeTimers()

    act(() => app.audio.stall())
    expect(showsLoading()).toBe(false)
    act(() => void vi.advanceTimersByTime(PLAY_ON_GRACE_MS))
    expect(showsLoading()).toBe(true)

    act(() => app.audio.playTo(751))
    expect(showsLoading()).toBe(false)
  })

  it('is the message that the file can’t be played, until the episode is tapped again', async () => {
    const app = await renderShow()
    await playTo(app, 750)
    await act(async () => app.audio.fail('NSURLErrorDomain -1100'))

    expect(within(miniPlayer()).getByRole('alert')).toHaveTextContent('Couldn’t load this episode from the publisher')
    expect(app.data.stateWrites()).toEqual([{ positionSeconds: 750 }])
    expect(app.device.playbackLog.lines().join('\n')).toContain('player failed at 750.0: NSURLErrorDomain -1100')

    await tap(app.user, first.title)
    expect(app.audio.loaded).toMatchObject({ status: 'waiting', position: 750 })
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('is that message with nothing more saved for the episode, wherever it is moved to', async () => {
    const app = await renderShow()
    await playTo(app, 750)
    await act(async () => app.audio.fail())

    await act(async () => app.player.seekTo(100))
    await setVisibility(app, 'hidden')

    expect(within(miniPlayer()).getByRole('alert')).toBeInTheDocument()
    expect(app.data.stateWrites()).toEqual([{ positionSeconds: 750 }])
  })
})

function setVisibility(app: { audio: FakeNativeBridge['audio'] }, state: 'hidden' | 'visible') {
  // Native code is told first, as it is on the phone.
  app.audio.background(state === 'hidden')
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: state })
  return act(async () => void document.dispatchEvent(new Event('visibilitychange')))
}

afterEach(() => void Reflect.deleteProperty(document, 'visibilityState'))

/** The last position saved to the backend, whichever episode it is for. */
const lastSave = (data: FakeDataApi) => data.stateWrites().at(-1)

async function signOut(user: User) {
  await openLibrary(user)
  await chooseLibraryAction(user, 'Sign out')
  await screen.findByRole('heading', { name: 'Sign in to TinCan' })
}

async function signIn(user: User) {
  await user.type(screen.getByLabelText('Email'), owner.email)
  await user.type(screen.getByLabelText('Password'), owner.password)
  await user.click(screen.getByRole('button', { name: 'Sign in' }))
  await openShow(user)
}

function row(title: string) {
  const list = screen.getByRole('list', { name: 'Episodes' })
  return within(list).getAllByRole('listitem').find((item) => within(item).queryByRole('heading', { name: title }))!
}

describe('the position', () => {
  afterEach(() => void vi.useRealTimers())

  it('is where an episode starts from, and is saved when it is paused', async () => {
    const app = await renderShow()
    await playTo(app, 750)
    await press(app.user, 'Pause')
    expect(lastSave(app.data)).toEqual({ positionSeconds: 750 })

    await tap(app.user, second.title)
    await tap(app.user, first.title)

    expect(app.audio.loaded).toMatchObject({ episode: { title: first.title }, position: 750 })
  })

  it('is saved when another episode replaces this one', async () => {
    const app = await renderShow()
    await playTo(app, 321)

    await tap(app.user, second.title)

    expect(app.audio.loaded).toMatchObject({ episode: { title: second.title }, position: 0, status: 'waiting' })
    expect(lastSave(app.data)).toEqual({ positionSeconds: 321 })
  })

  it('is saved at intervals while playing', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    const start = Date.parse('2026-11-14T09:00:00.000Z')
    vi.setSystemTime(start)
    const app = await renderShow()
    await playTo(app, 0.5)

    for (let seconds = 1; seconds <= 130; seconds++) {
      vi.setSystemTime(start + seconds * 1000)
      await act(async () => app.audio.playTo(seconds))
    }

    expect(app.data.stateWrites()).toEqual([
      { positionSeconds: SAVE_INTERVAL_MS / 1000 },
      { positionSeconds: (2 * SAVE_INTERVAL_MS) / 1000 },
    ])
  })

  it('is saved as the app goes to the background, and is the true one at once on return', async () => {
    const app = await renderShow()
    await playTo(app, 100)
    await openNowPlaying(app.user)
    await setVisibility(app, 'hidden')
    expect(lastSave(app.data)).toEqual({ positionSeconds: 100 })

    act(() => app.audio.playTo(900))
    expect(screen.getByRole('slider', { name: 'Seek' })).toHaveValue('100')
    await setVisibility(app, 'visible')

    expect(screen.getByRole('slider', { name: 'Seek' })).toHaveValue('900')
    expect(screen.getByRole('button', { name: 'Pause' })).toBeInTheDocument()
  })

  it('is saved on return if it was paused meanwhile, even if it was already paused when the app left', async () => {
    const app = await renderShow()
    await playTo(app, 100)
    await press(app.user, 'Pause')
    await setVisibility(app, 'hidden')
    act(() => {
      app.audio.playTo(200)
      app.audio.pauseByItself(500)
    })
    await setVisibility(app, 'visible')

    expect(screen.getByRole('button', { name: 'Play' })).toBeInTheDocument()
    expect(lastSave(app.data)).toEqual({ positionSeconds: 500 })
  })

  it('saved on another device is taken up while paused, and not saved again', async () => {
    const app = await renderShow()
    await playTo(app, 750)
    await press(app.user, 'Pause')
    const { id, podcastId } = app.audio.loaded!.episode
    const writes = app.data.stateWrites().length

    await act(async () => {
      await app.data.anotherDevice().saveEpisodeState(id, podcastId, { positionSeconds: 1200 }, new Date(Date.now() + 1000).toISOString())
    })
    expect(app.audio.loaded).toMatchObject({ status: 'paused', position: 1200 })
    await setVisibility(app, 'hidden')

    expect(app.data.stateWrites().slice(writes)).toEqual([{ positionSeconds: 1200 }])
  })

  it('saved on another device is passed over while playing', async () => {
    const app = await renderShow()
    await playTo(app, 750)
    const { id, podcastId } = app.audio.loaded!.episode

    await act(async () => {
      await app.data.anotherDevice().saveEpisodeState(id, podcastId, { positionSeconds: 1200 }, new Date().toISOString())
    })

    expect(app.audio.loaded?.position).toBe(750)
  })
})

describe('a change that native code stored while JavaScript was stopped', () => {
  const at = (time: string) => Date.parse(`2026-11-14T${time}:00.000Z`)
  afterEach(() => void vi.useRealTimers())

  /** Launches the app at 11:00, with a place at 15:00 in the first episode stored at 10:00. */
  async function launchWithStoredPlace(
    elsewhere?: { time: string; positionSeconds: number },
    prepare: (data: FakeDataApi, device: FakeDevice) => void = () => {},
  ) {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(at('09:00'))
    const data = fakeDataApi()
    const podcastId = data.seedPodcast('https://feeds.example.com/show.xml', show)
    const [firstId] = data.ingest(podcastId, [first, second, third])
    await fakeAuth(owner).signIn(owner.email, owner.password)
    const native = new FakeNativeBridge()
    native.changes.store({ kind: 'position', at: at('10:00'), episodeId: firstId, podcastId, position: 900 })
    const saveElsewhere = (time: string, positionSeconds: number) =>
      data.anotherDevice().saveEpisodeState(firstId, podcastId, { positionSeconds }, new Date(at(time)).toISOString())
    if (elsewhere) await saveElsewhere(elsewhere.time, elsewhere.positionSeconds)
    vi.setSystemTime(at('11:00'))
    const device = new FakeDevice()
    // Opened once before, so that it has its copy of the library.
    ;(await launch(data, new FakeNativeBridge(), device)).unmount()
    prepare(data, device)
    return { ...(await launch(data, native, device)), data, firstId, saveElsewhere }
  }

  it('is saved at launch, with the time it was made', async () => {
    const { data, firstId, saveElsewhere } = await launchWithStoredPlace({ time: '09:30', positionSeconds: 100 })
    await waitFor(() => expect(data.savedState(firstId)).toMatchObject({ positionSeconds: 900 }))

    // Made after it, though before it was sent.
    await act(async () => void (await saveElsewhere('10:30', 1200)))

    expect(data.savedState(firstId)).toMatchObject({ positionSeconds: 1200 })
  })

  it('loses to one made later on another device', async () => {
    const { data, firstId } = await launchWithStoredPlace({ time: '10:30', positionSeconds: 1200 })
    await waitFor(() => expect(data.stateWrites()).toContainEqual({ positionSeconds: 900 }))

    expect(data.savedState(firstId)).toMatchObject({ positionSeconds: 1200 })
    expect(within(row(first.title)).getByText('25 min left')).toBeInTheDocument()
  })

  it('waits for the network, and is then saved and removed from the phone', async () => {
    const app = await launchWithStoredPlace(undefined, (data) => data.goOffline())
    expect(await within(row(first.title)).findByText('30 min left')).toBeInTheDocument()

    app.data.goOnline()
    act(() => app.device.goOnline())

    await waitFor(() => expect(app.data.savedState(app.firstId)).toMatchObject({ positionSeconds: 900 }))
    await waitFor(() => expect(app.native.changes.stored).toEqual([]))
  })

  it('stays on the phone until the backend has it, as web storage can fail or be written late', async () => {
    const app = await launchWithStoredPlace(undefined, (data, device) => {
      data.goOffline()
      device.storage.full = true
    })
    expect(await within(row(first.title)).findByText('30 min left')).toBeInTheDocument()
    const native = app.native.endApp()
    app.unmount()

    app.data.goOnline()
    const next = await launch(app.data, native, app.device)

    await waitFor(() => expect(app.data.savedState(app.firstId)).toMatchObject({ positionSeconds: 900 }))
    await waitFor(() => expect(next.native.changes.stored).toEqual([]))
  })
})

describe('the end of an episode', () => {
  it('marks it played and plays the next one queued, from its own place', async () => {
    const app = await renderShow()
    await playTo(app, 2000)
    const firstId = app.audio.loaded!.episode.id
    await chooseAction(app.user, row(second.title), 'Add to queue')

    await act(async () => app.audio.playToEnd())

    expect(app.data.savedState(firstId)).toMatchObject({ played: true, positionSeconds: 2712 })
    expect(app.audio.loaded).toMatchObject({ episode: { title: second.title }, status: 'waiting', position: 0 })
    expect(miniPlayer()).toHaveTextContent(second.title)
    expect(app.data.savedState(app.audio.loaded!.episode.id)).toMatchObject({ queueOrder: null })
  })

  it('while JavaScript is stopped is dealt with once, on return', async () => {
    const app = await renderShow()
    await playTo(app, 2000)
    const firstId = app.audio.loaded!.episode.id
    await chooseAction(app.user, row(second.title), 'Add to queue')
    await chooseAction(app.user, row(third.title), 'Add to queue')
    await setVisibility(app, 'hidden')
    act(() => app.audio.playToEnd())
    expect(app.data.savedState(firstId)).toMatchObject({ played: false })

    await setVisibility(app, 'visible')

    expect(app.data.savedState(firstId)).toMatchObject({ played: true })
    expect(app.audio.loaded).toMatchObject({ episode: { title: second.title }, status: 'waiting' })
  })

  it('with nothing queued leaves it there, and play starts it again', async () => {
    const app = await renderShow()
    await playTo(app, 2000)
    await act(async () => app.audio.playToEnd())
    expect(app.audio.loaded).toMatchObject({ position: 2712, ended: false })
    expect(app.data.stateWrites()).toEqual([{ positionSeconds: 2712, played: true }])

    await press(app.user, 'Play')

    expect(app.audio.loaded).toMatchObject({ status: 'waiting', position: 0 })
  })

  it('is skipped to the next one queued, keeping the place', async () => {
    const app = await renderShow()
    await playTo(app, 321)
    const firstId = app.audio.loaded!.episode.id
    await chooseAction(app.user, row(second.title), 'Add to queue')

    // No screen has a button for it: on the web, only the OS media controls do.
    await act(async () => app.player.skipToNext())

    expect(app.audio.loaded).toMatchObject({ episode: { title: second.title }, status: 'waiting' })
    expect(app.data.savedState(firstId)).toMatchObject({ played: false, positionSeconds: 321 })
  })
})

describe('a page loaded again by iOS', () => {
  /** iOS ends the web process and Capacitor loads the page again, after whatever native audio does meanwhile. */
  async function reload(app: Awaited<ReturnType<typeof renderShow>>, meanwhile = () => {}) {
    app.native.endPage()
    app.unmount()
    meanwhile()
    return { data: app.data, ...(await launch(app.data, app.native, app.device)) }
  }

  it('joins the episode that is playing, without loading or stopping it', async () => {
    const app = await renderShow()
    await playTo(app, 100)
    const calls = app.audio.calls.length

    const next = await reload(app, () => app.audio.playTo(900))

    expect(await screen.findByRole('button', { name: 'Pause' })).toBeInTheDocument()
    await openNowPlaying(next.user)
    expect(screen.getByRole('slider', { name: 'Seek' })).toHaveValue('900')
    expect(screen.getByText('45:12')).toBeInTheDocument()
    expect(next.audio.calls.slice(calls)).not.toContain('load')
    expect(next.audio.calls.slice(calls)).not.toContain('stop')
    expect(next.device.playbackLog.lines().join('\n')).toContain('player joined native audio, playing at 900.0')

    await press(next.user, 'Pause')
    expect(next.audio.loaded).toMatchObject({ status: 'paused', position: 900 })
    expect(lastSave(next.data)).toEqual({ positionSeconds: 900 })
  })

  it('saves where it was paused meanwhile, and does not go back to the place saved before', async () => {
    const app = await renderShow()
    await playTo(app, 100)
    await setVisibility(app, 'hidden')

    const next = await reload(app, () => app.audio.pauseByItself(900))
    await setVisibility(next, 'visible')

    expect(next.audio.loaded).toMatchObject({ status: 'paused', position: 900 })
    expect(lastSave(next.data)).toEqual({ positionSeconds: 900 })
  })

  it('takes up a later position from another device if nothing here was left to save', async () => {
    const app = await renderShow()
    await playTo(app, 100)
    await press(app.user, 'Pause')
    const { id, podcastId } = app.audio.loaded!.episode

    const other = app.data.anotherDevice()
    app.native.endPage()
    await other.saveEpisodeState(id, podcastId, { positionSeconds: 1200 }, new Date(Date.now() + 1000).toISOString())
    const next = await reload(app)

    await waitFor(() => expect(next.audio.loaded).toMatchObject({ status: 'paused', position: 1200 }))
    expect(next.data.savedState(id)).toMatchObject({ positionSeconds: 1200 })
  })

  it('does not save again a position that the last page took up from another device', async () => {
    const app = await renderShow()
    await playTo(app, 100)
    await press(app.user, 'Pause')
    const { id, podcastId } = app.audio.loaded!.episode
    await act(async () => {
      await app.data.anotherDevice().saveEpisodeState(id, podcastId, { positionSeconds: 1200 }, new Date(Date.now() + 1000).toISOString())
    })
    await waitFor(() => expect(app.audio.loaded?.position).toBe(1200))
    const writes = app.data.stateWrites().length

    const next = await reload(app)
    await openNowPlaying(next.user)
    await setVisibility(next, 'hidden')

    // Saved again, it would win over anything the other device has changed since.
    expect(screen.getByRole('slider', { name: 'Seek' })).toHaveValue('1200')
    expect(next.data.stateWrites().slice(writes)).toEqual([])
  })

  it('deals with an end that the last page did not, and never with one that it did', async () => {
    const app = await renderShow()
    await playTo(app, 2000)
    const firstId = app.audio.loaded!.episode.id

    const next = await reload(app, () => app.audio.playToEnd())
    await waitFor(() => expect(next.data.savedState(firstId)).toMatchObject({ played: true }))
    const writes = next.data.stateWrites().length
    await chooseAction(next.user, row(second.title), 'Add to queue')
    const last = await reload(next)

    expect(last.audio.loaded).toMatchObject({ episode: { title: first.title }, status: 'paused' })
    expect(last.data.stateWrites().slice(writes).filter((write) => write.played)).toEqual([])
  })
})

describe('the episode last played', () => {
  it('is loaded at the next launch, paused in its place, and plays on without loading again', async () => {
    const app = await renderShow()
    await playTo(app, 750)
    await press(app.user, 'Pause')
    app.unmount()

    // The app was closed, so native code starts again from nothing.
    const next = await launch(app.data, new FakeNativeBridge(), app.device)
    expect(next.audio.loaded).toMatchObject({ episode: { title: first.title }, status: 'paused', position: 750 })
    expect(screen.getByRole('button', { name: 'Play' })).toBeInTheDocument()

    await press(next.user, 'Play')
    expect(next.audio.loaded).toMatchObject({ status: 'waiting', position: 750 })
    expect(next.audio.calls.filter((call) => call === 'load')).toHaveLength(1)
  })
})

describe('signing out and back in', () => {
  it('stops native audio, and then plays again as at launch', async () => {
    const app = await renderShow()
    await playTo(app, 750)

    await signOut(app.user)
    await waitFor(() => expect(app.audio.loaded).toBeNull())
    // Signing out has cleared what the device keeps by now, so nothing more may be kept.
    expect(app.data.stateWrites()).toEqual([])
    await signIn(app.user)
    expect(screen.queryByRole('region', { name: 'Mini player' })).not.toBeInTheDocument()

    await playTo(app, 10)
    expect(app.audio.loaded).toMatchObject({ status: 'playing', position: 10 })
    expect(screen.getByRole('button', { name: 'Pause' })).toBeInTheDocument()
  })
})

describe('an episode at an http address', () => {
  it('is asked for over https, as browsers do, and stays the same episode', async () => {
    const { audio, user } = await renderShow()

    await tap(user, third.title)

    expect(audio.loaded?.episode.enclosureUrl).toBe('https://media.example.com/show/ep3.mp3')
    expect(miniPlayer()).toHaveTextContent(third.title)
  })
})
