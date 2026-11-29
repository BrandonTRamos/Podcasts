import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { App } from './App'
import { SAVE_INTERVAL_MS } from './player'
import { fakeAuth, fakeDataApi, fakeIphoneServices, FakeNativeBridge } from './test/fakes'
import { openLibrary } from './test/ui'

// The iPhone app when a call, an alarm or another app takes the audio, or the
// output is lost. Native code decides what to do, without JavaScript
// (`Interruptions.swift`, which has its own tests). These are what the app
// then shows and saves. It can't tell one of these from another.

const owner = { email: 'owner@example.com', password: 'correct horse battery' }
const show = { title: 'The Example Show', artworkUrl: 'https://cdn.example.com/show/artwork.jpg' }
const first = {
  title: 'Episode 1: The Beginning',
  publishedAt: '2026-11-03T08:00:00.000Z',
  durationSeconds: 2700,
  enclosureUrl: 'https://media.example.com/show/ep1.mp3',
}

/** Plays the episode on to this position, with now playing open. */
async function renderPlaying(position: number) {
  const data = fakeDataApi()
  data.ingest(data.seedPodcast('https://feeds.example.com/show.xml', show), [first])
  await fakeAuth(owner).signIn(owner.email, owner.password)
  const native = new FakeNativeBridge()
  render(<App services={fakeIphoneServices({ auth: fakeAuth(owner), data, native })} />)
  const user = userEvent.setup()
  await openLibrary(user)
  const podcasts = await screen.findByRole('list', { name: 'Podcasts' })
  await user.click(within(podcasts).getByRole('button', { name: /The Example Show/ }))
  const episodes = await screen.findByRole('list', { name: 'Episodes' })
  await user.click(within(episodes).getByRole('button', { name: first.title }))
  await act(async () => native.audio.playTo(position, 2712))
  const miniPlayer = screen.getByRole('region', { name: 'Mini player' })
  await user.click(within(miniPlayer).getByRole('button', { name: new RegExp(first.title) }))
  return { audio: native.audio, user, saves: () => data.stateWrites().map((write) => write.positionSeconds) }
}

type Running = Awaited<ReturnType<typeof renderPlaying>>

/** The app goes to the background, where JavaScript hears nothing, or comes back. */
function setVisibility(app: Running, state: 'hidden' | 'visible') {
  // Native code is told first, as it is on the phone.
  app.audio.background(state === 'hidden')
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: state })
  return act(async () => void document.dispatchEvent(new Event('visibilitychange')))
}

afterEach(() => {
  Reflect.deleteProperty(document, 'visibilityState')
  vi.useRealTimers()
})

const seekBar = () => screen.getByRole('slider', { name: 'Seek' })
const button = (name: 'Play' | 'Pause') => screen.getByRole('button', { name })
const commands = ({ audio }: Running) => audio.calls.filter((call) => call !== 'saved')

describe('a pause that native code makes while the app is open', () => {
  it('shows, with the position saved, and the app asks nothing of native code', async () => {
    const app = await renderPlaying(750)
    const before = commands(app)

    await act(async () => app.audio.pauseByItself(752.4))

    expect(button('Play')).toBeInTheDocument()
    expect(seekBar()).toHaveValue('752.4')
    expect(app.saves()).toEqual([752.4])
    expect(commands(app)).toEqual(before)
  })

  it('shows as playing again when native code carries on, from the same place', async () => {
    const app = await renderPlaying(750)
    const before = commands(app)
    await act(async () => app.audio.pauseByItself(752.4))

    await act(async () => app.audio.carryOn())
    expect(button('Pause')).toBeInTheDocument()
    expect(seekBar()).toHaveValue('752.4')
    await act(async () => app.audio.playTo(753))

    expect(seekBar()).toHaveValue('753')
    expect(commands(app)).toEqual(before)
  })

  it('is saved each time, however many there are', async () => {
    const app = await renderPlaying(750)

    for (const position of [752, 760, 775]) {
      await act(async () => app.audio.playTo(position))
      await act(async () => app.audio.pauseByItself())
      await act(async () => app.audio.carryOn())
    }

    expect(app.saves()).toEqual([752, 760, 775])
  })

  it('can be ended by the listener, whatever native code is waiting for', async () => {
    const app = await renderPlaying(750)
    await act(async () => app.audio.pauseByItself(752))

    await app.user.click(button('Play'))

    expect(app.audio.loaded).toMatchObject({ status: 'waiting', position: 752 })
    expect(button('Pause')).toBeInTheDocument()
  })

  it('stays on screen if iOS refuses the listener the audio, as during a call', async () => {
    const app = await renderPlaying(750)
    await act(async () => app.audio.pauseByItself(752))

    app.audio.refuseAudio()
    await app.user.click(button('Play'))
    expect(button('Play')).toBeInTheDocument()

    // The call ends.
    await act(async () => app.audio.carryOn())
    expect(button('Pause')).toBeInTheDocument()
    expect(app.audio.loaded?.position).toBe(752)
  })
})

describe('what happened while JavaScript was stopped, on return', () => {
  it('shows as paused, with the position saved, where native code paused it', async () => {
    const app = await renderPlaying(750)
    await setVisibility(app, 'hidden')

    act(() => app.audio.pauseByItself(900))
    expect(button('Pause')).toBeInTheDocument()
    await setVisibility(app, 'visible')

    expect(button('Play')).toBeInTheDocument()
    expect(seekBar()).toHaveValue('900')
    expect(app.saves()).toEqual([750, 900])
  })

  it('shows as playing, with the position saved, where native code carried on', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    const app = await renderPlaying(750)
    await setVisibility(app, 'hidden')

    act(() => {
      app.audio.pauseByItself(900)
      app.audio.carryOn()
      app.audio.playTo(960)
    })
    vi.setSystemTime(Date.now() + SAVE_INTERVAL_MS)
    await setVisibility(app, 'visible')

    expect(button('Pause')).toBeInTheDocument()
    expect(seekBar()).toHaveValue('960')
    expect(app.saves()).toEqual([750, 960])
  })

  it('shows as playing where it had been paused as the app was left', async () => {
    const app = await renderPlaying(750)
    await act(async () => app.audio.pauseByItself(752))
    await setVisibility(app, 'hidden')

    act(() => app.audio.carryOn())
    await setVisibility(app, 'visible')

    expect(button('Pause')).toBeInTheDocument()
    expect(seekBar()).toHaveValue('752')
  })
})
