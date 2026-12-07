import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { App } from './App'
import {
  FakeAudio,
  fakeAuth,
  fakeDataApi,
  FakeDevice,
  fakeIphoneServices,
  FakeMediaSession,
  FakeNativeBridge,
  fakeWebServices,
} from './test/fakes'
import { chooseAction, chooseLibraryAction, openLibrary } from './test/ui'

// Signing out and back in, with the app open throughout: the downloads and the
// player start again from what this device keeps, as they do at launch.

const owner = { email: 'owner@example.com', password: 'correct horse battery' }
const show = { title: 'The Example Show' }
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
/** Where the backend puts a temporary copy. */
const stagedUrl = 'https://tincan-staging.s3.amazonaws.com/staged/request-1?X-Amz-Signature=abc'

const file = Uint8Array.from({ length: 1000 }, (_, i) => i % 251)

type User = ReturnType<typeof userEvent.setup>

/**
 * A show with two episodes, on a host that allows direct download unless
 * `cors` is false, and the app open at its page on a device. The backend
 * unsubscribes from a podcast once `beforeUnsubscribing` is done.
 */
async function setUp({ cors = true, reactStrictMode = false, beforeUnsubscribing = async () => {} } = {}) {
  const data = fakeDataApi()
  const { unsubscribe } = data
  data.unsubscribe = async (podcastId) => {
    await beforeUnsubscribing()
    return unsubscribe(podcastId)
  }
  data.ingest(data.seedPodcast('https://feeds.example.com/show.xml', show), [first, second])
  const device = new FakeDevice()
  device.network.host(first.enclosureUrl, file, { cors })
  device.network.host(stagedUrl, file)
  await fakeAuth(owner).signIn(owner.email, owner.password)
  const app = launch(data, device, { reactStrictMode })
  await openShow(app.user)
  return { data, device, ...app }
}

function launch(data: ReturnType<typeof fakeDataApi>, device: FakeDevice, { reactStrictMode = false } = {}) {
  const audio = new FakeAudio()
  const mediaSession = new FakeMediaSession()
  const services = fakeWebServices({ auth: fakeAuth(owner), data, audio, mediaSession, device })
  const { unmount } = render(<App services={services} />, { reactStrictMode })
  return { audio, mediaSession, unmount, user: userEvent.setup() }
}

/** The same show, and the app open at its page on an iPhone, over the stand-in native bridge. */
async function setUpIphone() {
  const data = fakeDataApi()
  data.ingest(data.seedPodcast('https://feeds.example.com/show.xml', show), [first, second])
  await fakeAuth(owner).signIn(owner.email, owner.password)
  const native = new FakeNativeBridge()
  render(<App services={fakeIphoneServices({ auth: fakeAuth(owner), data, native })} />)
  const user = userEvent.setup()
  await openShow(user)
  return { data, native, user }
}

async function openShow(user: User) {
  await openLibrary(user)
  await user.click(await screen.findByRole('button', { name: new RegExp(show.title) }))
  await screen.findByRole('list', { name: 'Episodes' })
}

async function signOut(user: User) {
  await openLibrary(user)
  await chooseLibraryAction(user, 'Sign out')
  await screen.findByRole('heading', { name: 'Sign in to TinCan' })
}

async function signIn(user: User) {
  await user.type(screen.getByLabelText('Email'), owner.email)
  await user.type(screen.getByLabelText('Password'), owner.password)
  await user.click(screen.getByRole('button', { name: 'Sign in' }))
  await screen.findByRole('navigation', { name: 'Sections' })
}

/** Signs in and opens the show's page, once all that is stored has been looked at. */
async function signInToShow(user: User) {
  await signIn(user)
  await openShow(user)
  await settle()
}

/** Lets everything that can happen without anything more arriving happen. */
async function settle() {
  await act(() => new Promise<void>((resolve) => setTimeout(resolve, 20)))
}

/** The first episode's entry in the list on screen. */
function row() {
  const item = screen.getAllByRole('listitem').find((li) => within(li).queryByRole('heading', { name: first.title }))
  if (!item) throw new Error('No episode in the list')
  return item
}

/** Downloads the first episode until 400 of its 1000 bytes are stored, and no more arrive. */
async function downloadPart(device: FakeDevice, user: User) {
  device.network.throttle()
  await chooseAction(user, row(), 'Download')
  device.network.deliver(400)
  await within(row()).findByText('40%')
}

function setVisibility(state: 'hidden' | 'visible') {
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: state })
  act(() => void document.dispatchEvent(new Event('visibilitychange')))
}

/** The listener leaves the app and comes back to it. */
async function returnToForeground() {
  setVisibility('hidden')
  setVisibility('visible')
  await settle()
}

/** Nothing is known of the first episode's download, and it can be downloaded. */
async function expectNotDownloaded(user: User) {
  expect(within(row()).queryByRole('alert')).not.toBeInTheDocument()
  expect(within(row()).queryByRole('progressbar')).not.toBeInTheDocument()
  expect(within(row()).queryByText(/Download/)).not.toBeInTheDocument()
  await user.click(within(row()).getByRole('button', { name: 'More actions' }))
  expect(within(row()).getByRole('button', { name: 'Download' })).toBeInTheDocument()
  await user.click(within(row()).getByRole('button', { name: 'More actions' }))
}

afterEach(() => {
  Reflect.deleteProperty(document, 'visibilityState')
})

describe('a download, after signing out and back in', () => {
  it('no longer says that it failed', async () => {
    const { device, user } = await setUp()
    device.network.refuse(first.enclosureUrl)
    await chooseAction(user, row(), 'Download')
    await within(row()).findByRole('alert')

    await signOut(user)
    await signInToShow(user)

    await expectNotDownloaded(user)
  })

  it('waits for the listener to resume it, if it was interrupted before', async () => {
    const { device, user } = await setUp()
    await downloadPart(device, user)
    device.network.dropConnection()
    await within(row()).findByRole('button', { name: 'Resume download' })
    device.network.reconnect()
    device.network.unthrottle()

    await signOut(user)
    await signInToShow(user)
    const requests = device.network.requests.length
    await returnToForeground()
    act(() => device.goOnline())
    await settle()

    expect(device.network.requests).toHaveLength(requests)
    expect(within(row()).getByText('40%')).toBeInTheDocument()
    await user.click(within(row()).getByRole('button', { name: 'Resume download' }))
    expect(await within(row()).findByText('Downloaded', {}, { timeout: 3000 })).toBeInTheDocument()
    expect(device.network.requests.at(-1)).toMatchObject({ range: 'bytes=400-' })
    expect(device.files.onlyFile()).toEqual(file)
  })

  it('shows as interrupted where it was at signing in, if it was running, though it carries on out of sight', async () => {
    const { device, user } = await setUp()
    await downloadPart(device, user)

    await signOut(user)
    expect(device.screenKeptOn()).toBe(true)
    device.network.deliver(100)
    await waitFor(() => expect(device.files.onlyFile()).toHaveLength(500))
    await signInToShow(user)

    expect(within(row()).getByText('50%')).toBeInTheDocument()
    expect(within(row()).getByText('Download interrupted')).toBeInTheDocument()
    device.network.unthrottle()
    await waitFor(() => expect(device.screenKeptOn()).toBe(false))
    expect(device.files.onlyFile()).toEqual(file)
    await returnToForeground()
    // Nothing tells the listener that it has finished.
    expect(within(row()).getByText('50%')).toBeInTheDocument()
    expect(within(row()).getByText('Download interrupted')).toBeInTheDocument()
    expect(device.network.requests).toHaveLength(1)
  })

  it('that finished out of sight streams until it is resumed, which finds it stored', async () => {
    const { audio, device, user } = await setUp()
    await downloadPart(device, user)
    await signOut(user)
    await signInToShow(user)
    device.network.unthrottle()
    await waitFor(() => expect(device.screenKeptOn()).toBe(false))

    await user.click(within(row()).getByRole('button', { name: first.title }))
    expect(audio.src).toBe(first.enclosureUrl)
    await user.click(within(row()).getByRole('button', { name: 'Resume download' }))

    expect(await within(row()).findByText('Downloaded')).toBeInTheDocument()
    expect(device.network.requests).toHaveLength(1)
    expect(device.files.onlyFile()).toEqual(file)
  })

  it('that finished out of sight shows as downloaded after signing out and in once more', async () => {
    const { device, user } = await setUp()
    await downloadPart(device, user)
    await signOut(user)
    await signInToShow(user)
    device.network.unthrottle()
    await waitFor(() => expect(device.screenKeptOn()).toBe(false))

    await signOut(user)
    await signInToShow(user)

    expect(within(row()).getByText('Downloaded')).toBeInTheDocument()
  })

  it('shows as interrupted, and never resumes by itself, if the connection then drops while it runs out of sight', async () => {
    const { device, user } = await setUp()
    await downloadPart(device, user)
    await signOut(user)
    await signInToShow(user)
    device.network.deliver(200)
    await waitFor(() => expect(device.files.onlyFile()).toHaveLength(600))

    act(() => device.goOffline())
    await waitFor(() => expect(device.screenKeptOn()).toBe(false))
    device.network.unthrottle()
    act(() => device.goOnline())
    await returnToForeground()

    expect(within(row()).getByText('40%')).toBeInTheDocument()
    expect(device.files.onlyFile()).toHaveLength(600)
    await user.click(within(row()).getByRole('button', { name: 'Resume download' }))
    expect(await within(row()).findByText('Downloaded', {}, { timeout: 3000 })).toBeInTheDocument()
    expect(device.network.requests.at(-1)).toMatchObject({ range: 'bytes=600-' })
    expect(device.files.onlyFile()).toEqual(file)
  })

  it('is forgotten if its copy was being prepared and the backend could not be reached', async () => {
    const { data, user } = await setUp({ cors: false })
    await chooseAction(user, row(), 'Download')
    await within(row()).findByText(/Preparing download/)

    await signOut(user)
    act(() => data.disconnect())
    act(() => data.reconnect())
    await signInToShow(user)
    await returnToForeground()

    await expectNotDownloaded(user)
    expect(data.stagingRequests()).toHaveLength(1)
  })

  it('is forgotten if its copy was being prepared, and nothing is said when that fails', async () => {
    const { data, user } = await setUp({ cors: false })
    await chooseAction(user, row(), 'Download')
    await within(row()).findByText(/Preparing download/)

    await signOut(user)
    await signInToShow(user)
    await expectNotDownloaded(user)
    act(() => data.finishStaging({ status: 'failed' }))
    await settle()

    await expectNotDownloaded(user)
  })

  it('is offered again if its file was cleared while signed out', async () => {
    const { device, user } = await setUp()
    await chooseAction(user, row(), 'Download')
    await within(row()).findByText('Downloaded', {}, { timeout: 3000 })

    await signOut(user)
    device.files.evictAll()
    await signInToShow(user)

    expect(within(row()).getByRole('button', { name: 'Download again' })).toBeInTheDocument()
    expect(within(row()).queryByText('Downloaded')).not.toBeInTheDocument()
  })

  it('has its files deleted if unsubscribing from its podcast only finishes once signed out', async () => {
    let finish!: () => void
    const finished = new Promise<void>((resolve) => (finish = resolve))
    const { device, user } = await setUp({ beforeUnsubscribing: () => finished })
    await chooseAction(user, row(), 'Download')
    await within(row()).findByText('Downloaded', {}, { timeout: 3000 })
    await user.click(screen.getByRole('button', { name: 'Unsubscribe' }))
    await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Unsubscribe' }))

    await signOut(user)
    expect(device.files.count()).toBe(1)
    finish()

    await waitFor(() => expect(device.files.count()).toBe(0))
  })
})

describe('before signing in', () => {
  it('looks at nothing stored, so a file cleared meanwhile is offered again', async () => {
    const { data, device, unmount, user } = await setUp()
    await chooseAction(user, row(), 'Download')
    await within(row()).findByText('Downloaded', {}, { timeout: 3000 })
    await signOut(user)
    unmount()
    const list = vi.spyOn(device.files, 'list')

    const relaunched = launch(data, device)
    await screen.findByRole('heading', { name: 'Sign in to TinCan' })
    await settle()
    expect(list).not.toHaveBeenCalled()
    device.files.evictAll()
    await signInToShow(relaunched.user)

    expect(within(row()).getByRole('button', { name: 'Download again' })).toBeInTheDocument()
  })
})

describe('playback, after signing out and back in', () => {
  /** What another tab of the web app leaves when the listener makes these choices in it. */
  function chooseInAnotherTab() {
    localStorage.setItem('tincan.playbackSpeed', '2')
    localStorage.setItem('tincan.skipSeconds', JSON.stringify({ back: 5, forward: 60 }))
  }

  async function playAndOpenNowPlaying(user: User) {
    await user.click(within(row()).getByRole('button', { name: first.title }))
    await user.click(
      within(screen.getByRole('region', { name: 'Mini player' })).getByRole('button', { name: new RegExp(first.title) }),
    )
  }

  for (const reactStrictMode of [false, true]) {
    it(`uses the speed and skips chosen meanwhile in another tab${reactStrictMode ? ', in strict mode too' : ''}`, async () => {
      const { audio, user } = await setUp({ reactStrictMode })
      await signOut(user)
      chooseInAnotherTab()

      await signInToShow(user)
      await playAndOpenNowPlaying(user)

      expect(audio.playbackRate).toBe(2)
      expect(screen.getByRole('button', { name: 'Skip back 5 seconds' })).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Skip forward 60 seconds' })).toBeInTheDocument()
    })
  }

  it('keeps this tab’s speed and skips until then', async () => {
    const { audio, user } = await setUp()
    chooseInAnotherTab()

    await playAndOpenNowPlaying(user)

    expect(audio.playbackRate).toBe(1)
    expect(screen.getByRole('button', { name: 'Skip back 15 seconds' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Skip forward 30 seconds' })).toBeInTheDocument()
  })

  it('uses the speed chosen before signing out', async () => {
    const { native, user } = await setUpIphone()
    await playAndOpenNowPlaying(user)
    await user.click(screen.getByRole('button', { name: /Change speed/ }))
    fireEvent.change(screen.getByRole('slider', { name: 'Playback speed' }), { target: { value: '1.85' } })
    await user.click(screen.getByRole('button', { name: 'Close now playing' }))

    await signOut(user)
    await signInToShow(user)
    await playAndOpenNowPlaying(user)

    await waitFor(() => expect(native.audio.speed).toBe(1.85))
  })
})

// As `main.tsx` renders the app: while developing, React then runs every effect twice.
describe('downloads, though React connects the app to them twice', () => {
  it('are listed, show their progress, and are resumed once when the app comes back', async () => {
    const { data, device, unmount, user } = await setUp({ reactStrictMode: true })
    await downloadPart(device, user)
    device.network.dropConnection()
    await within(row()).findByRole('button', { name: 'Resume download' })
    device.network.reconnect()
    const requests = device.network.requests.length
    await returnToForeground()
    expect(device.network.requests).toHaveLength(requests + 1)
    device.network.unthrottle()
    await within(row()).findByText('Downloaded', {}, { timeout: 3000 })
    expect(device.files.onlyFile()).toEqual(file)
    unmount()

    const relaunched = launch(data, device, { reactStrictMode: true })
    await openShow(relaunched.user)

    expect(await within(row()).findByText('Downloaded')).toBeInTheDocument()
  })

  it('start again from what is stored on signing in again', async () => {
    const { device, user } = await setUp({ reactStrictMode: true })
    await chooseAction(user, row(), 'Download')
    await within(row()).findByText('Downloaded', {}, { timeout: 3000 })

    await signOut(user)
    device.files.evictAll()
    await signInToShow(user)

    expect(within(row()).getByRole('button', { name: 'Download again' })).toBeInTheDocument()
  })
})
