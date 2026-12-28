import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Profiler } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { App } from './App'
import { PLAY_ON_GRACE_MS, SAVE_INTERVAL_MS } from './playerSettings'
import {
  fakeAuth,
  type FakeDataApi,
  fakeDataApi,
  FakeDevice,
  fakeIphoneServices,
  FakeNativeBridge,
} from './test/fakes'
import { failFile, playTo as playOnTo } from './test/nativePlayback'
import { chooseAction, openExampleShow, plays, setIphoneVisibility, signOutFromSettings } from './test/ui'
import { owner, first, show, second } from './test/shows'

// The iPhone app, over a fake of its native code.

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
  const committed = vi.fn()
  const { unmount } = render(
    <Profiler id="player" onRender={committed}>
      <App services={services} />
    </Profiler>,
  )
  const user = userEvent.setup()
  await openExampleShow(user)
  return { native, audio: native.audio, player: services.player, log: services.device.playbackLog, device, user, unmount, committed }
}

/** Taps the episode in the show's list, as opposed to the mini player. */
async function tap(user: User, title: string) {
  const list = screen.getByRole('list', { name: 'Episodes' })
  await user.click(within(list).getByRole('button', { name: plays(title) }))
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
  await playOnTo(app, position, duration)
}

async function openNowPlaying(user: User, title = first.title) {
  await user.click(within(miniPlayer()).getByRole('button', { name: new RegExp(title) }))
}

const press = (user: User, name: string) => user.click(screen.getByRole('button', { name }))
const showsLoading = () => screen.queryAllByRole('status').some((status) => status.textContent === 'Loading')

describe('the controls', () => {
  it('keeps time without redrawing the list and shows the live position as soon as Now Playing opens', async () => {
    const app = await renderShow()
    await playTo(app, 10)
    expect(app.committed).toHaveBeenCalled()
    app.committed.mockClear()
    await playOnTo(app, 11)
    await playOnTo(app, 12)
    expect(app.committed).not.toHaveBeenCalled()

    await openNowPlaying(app.user)
    const seek = screen.getByRole('slider', { name: 'Seek' })
    expect(seek).toHaveValue('12')
    await playOnTo(app, 13)
    expect(seek).toHaveValue('13')
  })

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
    expect(app.audio.relativeSeconds).toBeUndefined()

    await press(app.user, 'Skip back 15 seconds')
    expect(app.audio.loaded?.position).toBe(1785)
    expect(app.audio.relativeSeconds).toBe(-15)
    await press(app.user, 'Skip forward 30 seconds')
    expect(app.audio.loaded?.position).toBe(1815)
    expect(app.audio.relativeSeconds).toBe(30)

    fireEvent.change(screen.getByRole('slider', { name: 'Seek' }), { target: { value: '1800' } })
    await waitFor(() => expect(app.audio.loaded?.position).toBe(1800))
    expect(app.audio.relativeSeconds).toBeUndefined()

    await act(async () => app.audio.playTo(5))
    await press(app.user, 'Skip back 15 seconds')
    expect(app.audio.loaded?.position).toBe(0)
    expect(app.audio.relativeSeconds).toBe(-15)
    await act(async () => app.audio.playTo(2700))
    await press(app.user, 'Skip forward 30 seconds')
    expect(app.audio.loaded?.position).toBe(2712)
    expect(app.audio.relativeSeconds).toBe(30)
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
    await act(async () => app.player.setSkip('forward', 45))
    app.unmount()

    // The phone has been restarted, so native code starts again from nothing.
    const next = await launch(app.data, app.native.endApp(), app.device)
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
    const log = app.log.lines().join('\n')
    expect(log).toContain('native pause not done: UNAVAILABLE')
    expect(log).not.toContain('media.example.com')
    // It is still heard from after that.
    await act(async () => app.audio.pauseByItself(760))
    expect(screen.getByRole('button', { name: 'Play' })).toBeInTheDocument()
  })
})

describe('an episode that native audio does not load', () => {
  it('gives way to the one still playing, whose place is never saved as its own', async () => {
    const app = await renderShow()
    await playTo(app, 750)
    const firstId = app.audio.loaded!.episode!.id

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
    await failFile(app, 'NSURLErrorDomain -1100')

    expect(within(miniPlayer()).getByRole('alert')).toHaveTextContent('Couldn’t load this episode from the publisher')
    expect(app.data.stateWrites()).toEqual([{ positionSeconds: 750 }])
    expect(app.log.lines().join('\n')).toContain('player failed at 750.0: NSURLErrorDomain -1100')

    await tap(app.user, first.title)
    expect(app.audio.loaded).toMatchObject({ status: 'waiting', position: 750 })
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('offers a different recording only by explicit choice, from the start, keeping the last heard place', async () => {
    const app = await renderShow()
    await playTo(app, 750)
    await act(async () => app.audio.fail('unavailable', true))
    expect(app.audio.loaded).toMatchObject({ status: 'failed', position: 750 })
    await app.user.click(within(miniPlayer()).getByRole('button', { name: 'View error' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('may differ')
    await app.user.click(screen.getByRole('button', { name: 'Play publisher version from start' }))
    expect(app.audio.loaded).toMatchObject({ status: 'waiting', position: 0 })
    expect(app.data.stateWrites()).toEqual([{ positionSeconds: 750 }])
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('is that message with nothing more saved for the episode, wherever it is moved to', async () => {
    const app = await renderShow()
    await playTo(app, 750)
    await failFile(app)

    await act(async () => app.player.seekTo(100))
    await setIphoneVisibility(app, 'hidden')

    expect(within(miniPlayer()).getByRole('alert')).toBeInTheDocument()
    expect(app.data.stateWrites()).toEqual([{ positionSeconds: 750 }])
  })
})

afterEach(() => void Reflect.deleteProperty(document, 'visibilityState'))

/** The last position saved to the backend, whichever episode it is for. */
const lastSave = (data: FakeDataApi) => data.stateWrites().at(-1)

async function signOut(user: User) {
  await signOutFromSettings(user)
  await screen.findByRole('heading', { name: 'Sign in to TinCan' })
}

async function signIn(user: User) {
  await user.type(screen.getByLabelText('Email'), owner.email)
  await user.type(screen.getByLabelText('Password'), owner.password)
  await user.click(screen.getByRole('button', { name: 'Sign in' }))
  await openExampleShow(user)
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

  it('leaves no recurring journal reads at idle but still collects a later move while paused', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] })
    const app = await renderShow()
    const journal = app.native.changes
    const count = journal.reads
    await act(() => vi.advanceTimersByTimeAsync(10 * SAVE_INTERVAL_MS))
    expect(journal.reads).toBe(count)
    await playTo(app, 100)
    await act(async () => app.player.pause())
    await act(() => vi.advanceTimersByTimeAsync(3 * SAVE_INTERVAL_MS))
    const paused = journal.reads
    await act(() => vi.advanceTimersByTimeAsync(10 * SAVE_INTERVAL_MS))
    expect(journal.reads).toBe(paused)
    await act(async () => app.player.seekTo(42))
    const item = app.audio.loaded!.episode!
    // A paused ordinary seek stores its position on the next native checkpoint.
    journal.store({ kind: 'position', at: Date.now(), episodeId: item.id, podcastId: item.podcastId, position: 42 })
    await act(() => vi.advanceTimersByTimeAsync(SAVE_INTERVAL_MS))
    expect(lastSave(app.data)?.positionSeconds).toBe(42)
  })

  it('collects a paused Undo Skip checkpoint even just after the final read', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] })
    const app = await renderShow()
    await playTo(app, 100)
    await act(() => vi.advanceTimersByTimeAsync(SAVE_INTERVAL_MS - 1000))
    app.audio.automaticAdSkipping = true
    await act(async () => app.audio.skippedAd('skip', 100, 132))
    await act(async () => app.player.pause())
    await act(() => vi.advanceTimersByTimeAsync(1000))
    await act(async () => app.player.undoSkip('skip'))
    expect(app.audio.loaded).toMatchObject({ status: 'paused', position: 100 })
    const item = app.audio.loaded!.episode!
    await act(() => vi.advanceTimersByTimeAsync(5000))
    app.native.changes.store({ kind: 'position', at: Date.now(), episodeId: item.id, podcastId: item.podcastId, position: 100 })
    await act(() => vi.advanceTimersByTimeAsync(SAVE_INTERVAL_MS))
    expect(lastSave(app.data)?.positionSeconds).toBe(100)
  })

  it('retries a failed journal read while paused, then stops once it is clean', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] })
    const app = await renderShow()
    await playTo(app, 322)
    const journal = app.native.changes
    journal.refuseReading = true
    await act(async () => app.player.pause())
    await act(() => vi.advanceTimersByTimeAsync(2 * SAVE_INTERVAL_MS))
    journal.refuseReading = false
    await act(() => vi.advanceTimersByTimeAsync(3 * SAVE_INTERVAL_MS))
    expect(lastSave(app.data)?.positionSeconds).toBe(322)
    const count = journal.reads
    await act(() => vi.advanceTimersByTimeAsync(5 * SAVE_INTERVAL_MS))
    expect(journal.reads).toBe(count)
  })

  it('is saved at intervals while playing', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] })
    const app = await renderShow()
    await playTo(app, 0.5)

    for (let seconds = 1; seconds <= 130; seconds++) {
      await act(async () => app.audio.playTo(seconds))
      await act(async () => void vi.advanceTimersByTime(1000))
    }

    expect(app.data.stateWrites()).toHaveLength(Math.floor(130_000 / SAVE_INTERVAL_MS))
    expect(lastSave(app.data)?.positionSeconds).toBeGreaterThan(110)
  })

  it('is saved as the app goes to the background, and is the true one at once on return', async () => {
    const app = await renderShow()
    await playTo(app, 100)
    await openNowPlaying(app.user)
    await setIphoneVisibility(app, 'hidden')
    expect(lastSave(app.data)).toEqual({ positionSeconds: 100 })

    act(() => app.audio.playTo(900))
    expect(screen.getByRole('slider', { name: 'Seek' })).toHaveValue('100')
    await setIphoneVisibility(app, 'visible')

    expect(screen.getByRole('slider', { name: 'Seek' })).toHaveValue('900')
    expect(screen.getByRole('button', { name: 'Pause' })).toBeInTheDocument()
  })

  it('is saved on return if it was paused meanwhile, even if it was already paused when the app left', async () => {
    const app = await renderShow()
    await playTo(app, 100)
    await press(app.user, 'Pause')
    await setIphoneVisibility(app, 'hidden')
    act(() => {
      app.audio.playTo(200)
      app.audio.pauseByItself(500)
    })
    await setIphoneVisibility(app, 'visible')

    expect(screen.getByRole('button', { name: 'Play' })).toBeInTheDocument()
    expect(lastSave(app.data)).toEqual({ positionSeconds: 500 })
  })

  it('saved on another device is taken up while paused, and not saved again', async () => {
    const app = await renderShow()
    await playTo(app, 750)
    await press(app.user, 'Pause')
    const { id, podcastId } = app.audio.loaded!.episode!
    const writes = app.data.stateWrites().length

    await act(async () => {
      await app.data.anotherDevice().saveEpisodeState(id, podcastId, { positionSeconds: 1200 }, new Date(Date.now() + 1000).toISOString())
    })
    expect(app.audio.loaded).toMatchObject({ status: 'paused', position: 1200 })
    await setIphoneVisibility(app, 'hidden')

    expect(app.data.stateWrites().slice(writes)).toEqual([{ positionSeconds: 1200 }])
  })

  it('saved on another device is passed over while playing', async () => {
    const app = await renderShow()
    await playTo(app, 750)
    const { id, podcastId } = app.audio.loaded!.episode!

    await act(async () => {
      await app.data.anotherDevice().saveEpisodeState(id, podcastId, { positionSeconds: 1200 }, new Date().toISOString())
    })

    expect(app.audio.loaded?.position).toBe(750)
  })
})

describe('the end of an episode', () => {
  it('marks it played and plays the next one queued, from its own place', async () => {
    const app = await renderShow()
    await playTo(app, 2000)
    const firstId = app.audio.loaded!.episode!.id
    await chooseAction(app.user, row(second.title), 'Add to queue')

    await act(async () => app.audio.playToEnd())

    expect(app.data.savedState(firstId)).toMatchObject({ played: true, positionSeconds: 2712 })
    expect(app.audio.loaded).toMatchObject({ episode: { title: second.title }, status: 'waiting', position: 0 })
    expect(miniPlayer()).toHaveTextContent(second.title)
    expect(app.data.savedState(app.audio.loaded!.episode!.id)).toMatchObject({ queueOrder: null })
  })

  it('while JavaScript is stopped is dealt with once, on return', async () => {
    const app = await renderShow()
    await playTo(app, 2000)
    const firstId = app.audio.loaded!.episode!.id
    await chooseAction(app.user, row(second.title), 'Add to queue')
    await chooseAction(app.user, row(third.title), 'Add to queue')
    await setIphoneVisibility(app, 'hidden')
    act(() => app.audio.playToEnd())
    expect(app.data.savedState(firstId)).toMatchObject({ played: false })

    await setIphoneVisibility(app, 'visible')

    expect(app.data.savedState(firstId)).toMatchObject({ played: true })
    expect(app.audio.loaded).toMatchObject({ episode: { title: second.title }, status: 'waiting' })
  })

  it('with nothing queued leaves it there, and play starts it again', async () => {
    const app = await renderShow()
    await playTo(app, 2000)
    await act(async () => app.audio.playToEnd())
    expect(app.audio.loaded).toMatchObject({ status: 'paused', position: 2712 })
    expect(app.native.changes.stored).toEqual([])
    expect(app.data.stateWrites().filter((write) => write.played)).toEqual([{ positionSeconds: 2712, played: true }])

    await press(app.user, 'Play')

    expect(app.audio.loaded).toMatchObject({ status: 'waiting', position: 0 })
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
    expect(next.log.lines().join('\n')).toContain('player joined native audio, playing at 900.0')

    await press(next.user, 'Pause')
    expect(next.audio.loaded).toMatchObject({ status: 'paused', position: 900 })
    expect(lastSave(next.data)).toEqual({ positionSeconds: 900 })
  })

  it('saves where it was paused meanwhile, and does not go back to the place saved before', async () => {
    const app = await renderShow()
    await playTo(app, 100)
    await setIphoneVisibility(app, 'hidden')

    const next = await reload(app, () => app.audio.pauseByItself(900))
    await setIphoneVisibility(next, 'visible')

    expect(next.audio.loaded).toMatchObject({ status: 'paused', position: 900 })
    expect(lastSave(next.data)).toEqual({ positionSeconds: 900 })
  })

  it('takes up a later position from another device if nothing here was left to save', async () => {
    const app = await renderShow()
    await playTo(app, 100)
    await press(app.user, 'Pause')
    const { id, podcastId } = app.audio.loaded!.episode!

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
    const { id, podcastId } = app.audio.loaded!.episode!
    await act(async () => {
      await app.data.anotherDevice().saveEpisodeState(id, podcastId, { positionSeconds: 1200 }, new Date(Date.now() + 1000).toISOString())
    })
    await waitFor(() => expect(app.audio.loaded?.position).toBe(1200))
    const writes = app.data.stateWrites().length

    const next = await reload(app)
    await openNowPlaying(next.user)
    await setIphoneVisibility(next, 'hidden')

    // Saved again, it would win over anything the other device has changed since.
    expect(screen.getByRole('slider', { name: 'Seek' })).toHaveValue('1200')
    expect(next.data.stateWrites().slice(writes)).toEqual([])
  })

  it('deals with an end that the last page did not, and never with one that it did', async () => {
    const app = await renderShow()
    await playTo(app, 2000)
    const firstId = app.audio.loaded!.episode!.id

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

    expect(audio.loaded?.episode?.enclosureUrl).toBe('https://media.example.com/show/ep3.mp3')
    expect(miniPlayer()).toHaveTextContent(third.title)
  })
})
