import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { App } from './App'
import { LONG_PRESS_MS } from './longPress'
import { fakeAuth, type FakeDataApi, fakeDataApi, FakeDevice, fakeIphoneServices, FakeNativeBridge } from './test/fakes'
import { openLibrary } from './test/ui'

// The iPhone app's lock screen, Control Center, and headphone and Bluetooth
// buttons. Native code does all of it, without JavaScript: these are what it
// is told beforehand, and what the app shows afterwards.

const owner = { email: 'owner@example.com', password: 'correct horse battery' }
const show = { title: 'The Example Show', artworkUrl: 'https://cdn.example.com/show/artwork.jpg' }
const first = {
  title: 'Episode 1: The Beginning',
  publishedAt: '2026-11-03T08:00:00.000Z',
  durationSeconds: 2700,
  enclosureUrl: 'https://media.example.com/show/ep1.mp3',
}

type User = ReturnType<typeof userEvent.setup>
type Running = Awaited<ReturnType<typeof renderShow>>

async function renderShow({ artworkUrl = show.artworkUrl }: { artworkUrl?: string | null } = {}) {
  const data = fakeDataApi()
  data.ingest(data.seedPodcast('https://feeds.example.com/show.xml', { ...show, artworkUrl }), [first])
  await fakeAuth(owner).signIn(owner.email, owner.password)
  return launch(data)
}

/** Launches the app, or loads its page again, and opens the show from the library. */
async function launch(data: FakeDataApi, native = new FakeNativeBridge(), device = new FakeDevice()) {
  const { unmount } = render(<App services={fakeIphoneServices({ auth: fakeAuth(owner), data, native, device })} />)
  const user = userEvent.setup()
  await openShow(user)
  return { data, native, audio: native.audio, device, user, unmount }
}

async function openShow(user: User) {
  await openLibrary(user)
  // The mini player names the show too.
  const podcasts = await screen.findByRole('list', { name: 'Podcasts' })
  await user.click(within(podcasts).getByRole('button', { name: /The Example Show/ }))
  await screen.findByRole('list', { name: 'Episodes' })
}

/** Plays the episode from the show's list, on to this position, and opens now playing. */
async function playTo(app: Running, position: number) {
  const list = screen.getByRole('list', { name: 'Episodes' })
  await app.user.click(within(list).getByRole('button', { name: first.title }))
  await act(async () => app.audio.playTo(position, 2712))
  const miniPlayer = screen.getByRole('region', { name: 'Mini player' })
  await app.user.click(within(miniPlayer).getByRole('button', { name: new RegExp(first.title) }))
}

/** The app goes to the background, where JavaScript hears nothing, or comes back. */
function setVisibility(app: Running, state: 'hidden' | 'visible') {
  // Native code is told first, as it is on the phone.
  app.audio.background(state === 'hidden')
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: state })
  return act(async () => void document.dispatchEvent(new Event('visibilitychange')))
}

afterEach(() => void Reflect.deleteProperty(document, 'visibilityState'))

const seekBar = () => screen.getByRole('slider', { name: 'Seek' })
const lastSave = (app: Running) => app.data.stateWrites().at(-1)

describe('the skip intervals', () => {
  afterEach(() => void vi.useRealTimers())

  it('reach native code as the app starts, as they were last chosen', async () => {
    const app = await renderShow()
    await waitFor(() => expect(app.audio.skip).toEqual({ back: 15, forward: 30 }))
    localStorage.setItem('tincan.skipSeconds', JSON.stringify({ back: 10, forward: 45 }))
    app.unmount()

    // The phone has been restarted, so native code starts again from nothing.
    const next = await launch(app.data)

    await waitFor(() => expect(next.audio.skip).toEqual({ back: 10, forward: 45 }))
  })
  it('reach native code at once when one is changed, without disturbing what plays', async () => {
    const app = await renderShow()
    await playTo(app, 750)

    vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ['setTimeout', 'clearTimeout'] })
    const button = screen.getByRole('button', { name: 'Skip forward 30 seconds' })
    fireEvent.pointerDown(button, { button: 0 })
    act(() => void vi.advanceTimersByTime(LONG_PRESS_MS))
    fireEvent.pointerUp(button)
    fireEvent.click(button)
    vi.useRealTimers()
    await app.user.click(screen.getByRole('button', { name: '90 seconds' }))

    expect(app.audio.skip).toEqual({ back: 15, forward: 90 })
    expect(app.audio.loaded).toMatchObject({ status: 'playing', position: 750 })
  })
})

describe('what is playing', () => {
  it('reaches native code with the episode: its title, its show, its artwork and its length until the file’s is known', async () => {
    const app = await renderShow()

    await playTo(app, 750)

    expect(app.audio.loaded?.episode).toMatchObject({
      title: first.title,
      podcastTitle: show.title,
      artworkUrl: show.artworkUrl,
      durationSeconds: first.durationSeconds,
    })
  })

  it('has its artwork asked for over https, as its audio is, or none', async () => {
    const plain = await renderShow({ artworkUrl: 'http://cdn.example.com/show/artwork.jpg' })
    await playTo(plain, 750)
    expect(plain.audio.loaded?.episode.artworkUrl).toBe('https://cdn.example.com/show/artwork.jpg')
    plain.unmount()

    const without = await renderShow({ artworkUrl: null })
    await playTo(without, 750)
    expect(without.audio.loaded?.episode.artworkUrl).toBeNull()
  })
})

describe('a control used on the lock screen, or a button on headphones', () => {
  it('shows in the app at once while it is open, as in Control Center', async () => {
    const app = await renderShow()
    await playTo(app, 750)

    await act(async () => app.audio.useControl('pause'))
    expect(screen.getByRole('button', { name: 'Play' })).toBeInTheDocument()
    expect(lastSave(app)).toEqual({ positionSeconds: 750 })

    await act(async () => app.audio.useControl('skipBack'))
    expect(seekBar()).toHaveValue('735')
    await act(async () => app.audio.useControl('skipForward'))
    expect(seekBar()).toHaveValue('765')
    await act(async () => app.audio.scrubTo(1800))
    expect(seekBar()).toHaveValue('1800')
    expect(lastSave(app)).toEqual({ positionSeconds: 1800 })

    await act(async () => app.audio.useControl('play'))
    expect(screen.getByRole('button', { name: 'Pause' })).toBeInTheDocument()
  })

  it('works while JavaScript is stopped, and shows on return, where it paused the episode', async () => {
    const app = await renderShow()
    await playTo(app, 750)
    await setVisibility(app, 'hidden')

    act(() => {
      app.audio.useControl('skipForward')
      app.audio.useControl('skipForward')
      app.audio.useControl('pause')
    })
    expect(screen.getByRole('button', { name: 'Pause' })).toBeInTheDocument()
    await setVisibility(app, 'visible')

    expect(screen.getByRole('button', { name: 'Play' })).toBeInTheDocument()
    expect(seekBar()).toHaveValue('810')
    expect(lastSave(app)).toEqual({ positionSeconds: 810 })
  })

  it('works while JavaScript is stopped, and shows on return, where it played or moved a paused one', async () => {
    const app = await renderShow()
    await playTo(app, 750)
    await app.user.click(screen.getByRole('button', { name: 'Pause' }))

    await setVisibility(app, 'hidden')
    act(() => app.audio.scrubTo(1800))
    await setVisibility(app, 'visible')
    expect(seekBar()).toHaveValue('1800')
    expect(lastSave(app)).toEqual({ positionSeconds: 1800 })

    await setVisibility(app, 'hidden')
    act(() => {
      app.audio.useControl('play')
      app.audio.playTo(1900)
    })
    await setVisibility(app, 'visible')
    expect(screen.getByRole('button', { name: 'Pause' })).toBeInTheDocument()
    expect(seekBar()).toHaveValue('1900')
  })
})
