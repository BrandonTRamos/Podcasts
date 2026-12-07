import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { App } from './App'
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
import { failFile, loadLength, playback, playTo } from './test/nativePlayback'
import { chooseLibraryAction, openLibrary } from './test/ui'

const owner = { email: 'owner@example.com', password: 'correct horse battery' }
const show = { title: 'The Example Show', artworkUrl: 'https://cdn.example.com/show/artwork.jpg' }
const first = {
  title: 'Episode 1: The Beginning',
  publishedAt: '2026-11-03T08:00:00.000Z',
  durationSeconds: 2700,
  enclosureUrl: 'https://media.example.com/show/ep1.mp3',
}

type User = ReturnType<typeof userEvent.setup>

/** A backend holding one show with one episode, and a device signed in to it. */
async function setUp() {
  const data = fakeDataApi()
  const podcastId = data.seedPodcast('https://feeds.example.com/show.xml', show)
  const [firstId] = data.ingest(podcastId, [first])
  await fakeAuth(owner).signIn(owner.email, owner.password)
  return { data, podcastId, firstId, device: new FakeDevice() }
}

/** Launches the app on the device and opens the library. */
async function launch(data: FakeDataApi, device: FakeDevice, audio = new FakeAudio()) {
  const mediaSession = new FakeMediaSession()
  const { unmount } = render(<App services={fakeWebServices({ auth: fakeAuth(owner), data, audio, mediaSession, device })} />)
  const user = userEvent.setup()
  await openLibrary(user)
  await act(async () => {})
  return { audio, mediaSession, user, unmount }
}

/** Launches the iPhone app on the device and opens the library. Native code starts from nothing, as after the app was closed. */
async function launchOnIphone(data: FakeDataApi, device: FakeDevice) {
  const native = new FakeNativeBridge()
  const { unmount } = render(<App services={fakeIphoneServices({ auth: fakeAuth(owner), data, native, device })} />)
  const user = userEvent.setup()
  await openLibrary(user)
  await act(async () => {})
  return { native, user, unmount }
}

async function openShow(user: User) {
  await user.click(within(await screen.findByRole('list', { name: 'Podcasts' })).getByRole('button', { name: /The Example Show/ }))
  await screen.findByRole('list', { name: 'Episodes' })
}

const miniPlayer = () => screen.getByRole('region', { name: 'Mini player' })

/** Whether this part of the screen tells the listener, and assistive technology, that the episode is loading. */
function showsLoading(region: HTMLElement) {
  return within(region)
    .queryAllByRole('status')
    .some((status) => status.textContent === 'Loading')
}

/** Plays the episode, then pauses it 12:30 in, and closes the app. */
async function playThenClose(data: FakeDataApi, device: FakeDevice) {
  const { audio, user, unmount } = await launch(data, device)
  await openShow(user)
  await user.click(within(screen.getByRole('list', { name: 'Episodes' })).getByRole('button', { name: first.title }))
  act(() => audio.loadMetadata(2712))
  act(() => audio.progressTo(750))
  await user.click(within(miniPlayer()).getByRole('button', { name: 'Pause' }))
  unmount()
}

/** The same, on the iPhone app. */
async function playThenCloseOnIphone(data: FakeDataApi, device: FakeDevice) {
  const { native, user, unmount } = await launchOnIphone(data, device)
  await openShow(user)
  await user.click(within(screen.getByRole('list', { name: 'Episodes' })).getByRole('button', { name: first.title }))
  await playTo(native, 750, 2712)
  await user.click(within(miniPlayer()).getByRole('button', { name: 'Pause' }))
  unmount()
}

describe('the episode last played', () => {
  it('is ready to play, paused, in the mini player on the library at the next launch', async () => {
    const { data, device } = await setUp()
    await playThenCloseOnIphone(data, device)

    const { native } = await launchOnIphone(data, device)

    expect(await screen.findByRole('region', { name: 'Mini player' })).toHaveTextContent(first.title)
    expect(within(miniPlayer()).getByRole('button', { name: 'Play' })).toBeInTheDocument()
    expect(within(miniPlayer()).queryByText('Loading')).not.toBeInTheDocument()
    // Its file is loaded, paused where it will start, but nothing plays until the listener asks.
    expect(playback(native)).toMatchObject({ address: first.enclosureUrl, position: 750, playing: false })
  })

  it('shows as loading from play until its position first moves, though its metadata had loaded', async () => {
    const { data, device } = await setUp()
    await playThenCloseOnIphone(data, device)
    const { native, user } = await launchOnIphone(data, device)
    await loadLength(native, 2712)

    await user.click(within(miniPlayer()).getByRole('button', { name: 'Play' }))

    expect(showsLoading(miniPlayer())).toBe(true)
    await playTo(native, 750.25)
    expect(showsLoading(miniPlayer())).toBe(false)
  })

  it('shows that its file failed, if it fails to load before it is played, and saves nothing; tapped in a list, it loads again and plays', async () => {
    const { data, device } = await setUp()
    await playThenCloseOnIphone(data, device)
    const { native, user } = await launchOnIphone(data, device)
    expect(playback(native)).toMatchObject({ address: first.enclosureUrl, position: 750, playing: false, loads: 1 })
    const writes = data.stateWrites().length

    await failFile(native)

    // The iPhone app shows the failure, and has no Play for it, as the owner accepted on 2026-12-07.
    expect(within(miniPlayer()).getByRole('alert')).toHaveTextContent('Couldn’t load this episode from the publisher')
    expect(within(miniPlayer()).queryByRole('button', { name: 'Play' })).not.toBeInTheDocument()
    expect(data.stateWrites()).toHaveLength(writes)
    await openShow(user)
    await user.click(within(screen.getByRole('list', { name: 'Episodes' })).getByRole('button', { name: first.title }))
    // Native code deals with a failed file afresh when asked to play it.
    expect(playback(native)).toMatchObject({ address: first.enclosureUrl, position: 750, playing: true })
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('shows where it will start in now playing, before it plays', async () => {
    const { data, device } = await setUp()
    await playThenCloseOnIphone(data, device)

    const { user } = await launchOnIphone(data, device)
    await user.click(within(await screen.findByRole('region', { name: 'Mini player' })).getByRole('button', { name: new RegExp(first.title) }))

    expect(await screen.findByText('12:30')).toBeInTheDocument()
  })

  it('shows where it will start before its metadata has loaded, though the browser holds seeks until then', async () => {
    const { data, device } = await setUp()
    await playThenClose(data, device)
    const audio = new FakeAudio()
    audio.ignoreEarlySeeks()

    const { user } = await launch(data, device, audio)
    await user.click(within(miniPlayer()).getByRole('button', { name: new RegExp(first.title) }))

    expect(await screen.findByText('12:30')).toBeInTheDocument()
    act(() => audio.loadMetadata(2712))
    expect(audio.currentTime).toBe(750)
  })

  it('starts where the listener sought to before playing it', async () => {
    const { data, device } = await setUp()
    await playThenCloseOnIphone(data, device)
    const { native, user } = await launchOnIphone(data, device)
    await user.click(within(miniPlayer()).getByRole('button', { name: new RegExp(first.title) }))

    await user.click(screen.getByRole('button', { name: 'Skip forward 30 seconds' }))
    expect(await screen.findByText('13:00')).toBeInTheDocument()
    await loadLength(native, 2712)
    await user.click(screen.getByRole('button', { name: 'Play' }))

    expect(playback(native)).toMatchObject({ position: 780, playing: true, loads: 1 })
  })

  it('is not ready after unsubscribing from its podcast', async () => {
    const { data, device } = await setUp()
    await playThenCloseOnIphone(data, device)
    const relaunched = await launchOnIphone(data, device)
    await openShow(relaunched.user)
    await relaunched.user.click(screen.getByRole('button', { name: 'Unsubscribe' }))
    const dialog = screen.getByRole('alertdialog', { name: `Unsubscribe from ${show.title}?` })
    await relaunched.user.click(within(dialog).getByRole('button', { name: 'Unsubscribe' }))
    relaunched.unmount()

    await launchOnIphone(data, device)

    expect(screen.queryByRole('region', { name: 'Mini player' })).not.toBeInTheDocument()
  })

  it('is forgotten on signing out', async () => {
    const { data, device } = await setUp()
    await playThenCloseOnIphone(data, device)
    const relaunched = await launchOnIphone(data, device)
    await chooseLibraryAction(relaunched.user, 'Sign out')
    relaunched.unmount()
    await fakeAuth(owner).signIn(owner.email, owner.password)

    await launchOnIphone(data, device)

    expect(screen.queryByRole('region', { name: 'Mini player' })).not.toBeInTheDocument()
  })
})
