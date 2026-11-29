import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it } from 'vitest'
import { App } from './App'
import { fakeAuth, type FakeDataApi, fakeDataApi, FakeDevice, fakeIphoneServices, FakeNativeBridge } from './test/fakes'
import { storedAt } from './test/fakeNativeDownloads'
import { chooseAction, chooseLibraryAction, openLibrary } from './test/ui'

// The iPhone app's downloads, which native code and iOS do, over a fake of both.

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
type Running = Awaited<ReturnType<typeof renderShow>>

async function renderShow() {
  const data = fakeDataApi()
  data.ingest(data.seedPodcast('https://feeds.example.com/show.xml', show), [first, second, third])
  await fakeAuth(owner).signIn(owner.email, owner.password)
  return launch(data)
}

/** Launches the app, or loads its page again, and opens the show from the library. */
async function launch(data: FakeDataApi, native = new FakeNativeBridge(), device = new FakeDevice()) {
  const services = fakeIphoneServices({ auth: fakeAuth(owner, { device }), data, native, device })
  const { unmount } = render(<App services={services} />)
  const user = userEvent.setup()
  await openShow(user)
  const { audio, downloads } = native
  return { data, native, audio, downloads, device, log: services.device.playbackLog, user, unmount }
}

async function openShow(user: User) {
  await openLibrary(user)
  // The mini player names the show too.
  const podcasts = await screen.findByRole('list', { name: 'Podcasts' })
  await user.click(within(podcasts).getByRole('button', { name: /The Example Show/ }))
  await screen.findByRole('list', { name: 'Episodes' })
}

/** The episode's entry in the list on screen. */
function row(title: string) {
  const item = screen.getAllByRole('listitem').find((li) => within(li).queryByRole('heading', { name: title }))
  if (!item) throw new Error(`No episode "${title}" in the list`)
  return item
}

const miniPlayer = () => screen.getByRole('region', { name: 'Mini player' })

const startDownload = ({ user }: Running, title: string) => chooseAction(user, row(title), 'Download')

/** Downloads the whole episode. */
async function download(app: Running, title: string) {
  await startDownload(app, title)
  act(() => app.downloads.finish(title))
}

/** Taps the episode in the show's list, as opposed to the mini player. */
async function tap({ user }: Pick<Running, 'user'>, title: string) {
  await user.click(within(row(title)).getByRole('button', { name: title }))
}

/** The app goes to the background, where JavaScript hears nothing, or comes back. */
async function setVisibility(app: Running, state: 'hidden' | 'visible') {
  // Native code is told first, as it is on the phone.
  app.audio.background(state === 'hidden')
  app.downloads.background(state === 'hidden')
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: state })
  await act(async () => void document.dispatchEvent(new Event('visibilitychange')))
}

afterEach(() => {
  Reflect.deleteProperty(document, 'visibilityState')
})

describe('downloading an episode', () => {
  it('starts from the same control as on the web, and shows how much has arrived', async () => {
    const app = await renderShow()

    await startDownload(app, first.title)

    expect(app.downloads.started).toMatchObject([{ title: first.title, address: first.enclosureUrl }])
    expect(within(row(first.title)).getByRole('progressbar', { name: 'Download progress' })).toBeInTheDocument()

    act(() => app.downloads.arrive(first.title, 400, 1000))
    expect(within(row(first.title)).getByText('40%')).toBeInTheDocument()
    expect(within(row(first.title)).queryByText('Downloaded')).not.toBeInTheDocument()
  })

  it('shows it as downloading at once, whatever native code says before it has been asked', async () => {
    const app = await renderShow()
    await download(app, second.title)
    const answer = app.downloads.holdStarting()

    await startDownload(app, first.title)
    expect(within(row(first.title)).getByRole('progressbar', { name: 'Download progress' })).toBeInTheDocument()
    act(() => app.downloads.arrive(second.title, 1000, 1000))
    expect(within(row(first.title)).getByRole('progressbar', { name: 'Download progress' })).toBeInTheDocument()

    await act(async () => answer())
    act(() => app.downloads.arrive(first.title, 400, 1000))
    expect(within(row(first.title)).getByText('40%')).toBeInTheDocument()
  })

  it('asks for a file at an http address over https, and for its show’s artwork to be kept too', async () => {
    const app = await renderShow()

    await startDownload(app, third.title)

    expect(app.downloads.started).toEqual([
      { title: third.title, address: 'https://media.example.com/show/ep3.mp3', artworkUrl: show.artworkUrl },
    ])
  })

  it('never asks the backend for a copy, whatever goes wrong', async () => {
    const app = await renderShow()
    await startDownload(app, first.title)
    expect(app.downloads.started).toHaveLength(1)

    act(() => app.downloads.fail(first.title, 'unavailable'))
    expect(within(row(first.title)).getByRole('alert')).toHaveTextContent('its publisher’s host didn’t send the file')
    expect(app.data.stagingRequests()).toEqual([])

    await app.user.click(within(row(first.title)).getByRole('button', { name: 'Try again' }))
    expect(app.downloads.started).toHaveLength(2)
    expect(within(row(first.title)).getByRole('progressbar')).toBeInTheDocument()
  })

  it('says when the phone has no room, even to begin, and logs why with no address', async () => {
    const app = await renderShow()
    app.downloads.refuseNext('start', 'NO_SPACE')

    await startDownload(app, first.title)

    expect(await within(row(first.title)).findByRole('alert')).toHaveTextContent('Not enough space on this device')
    expect(app.log.lines().join('\n')).toMatch(/download not started: NO_SPACE/)
    expect(app.log.lines().join('\n')).not.toContain('media.example.com')

    await app.user.click(within(row(first.title)).getByRole('button', { name: 'Try again' }))
    expect(app.downloads.started).toHaveLength(1)
    expect(within(row(first.title)).queryByRole('alert')).not.toBeInTheDocument()
  })
})

describe('playing a downloaded episode', () => {
  it('has the badge, and gives the player its stored copy', async () => {
    const app = await renderShow()
    await download(app, first.title)
    expect(within(row(first.title)).getByText('Downloaded')).toBeInTheDocument()

    await tap(app, first.title)
    expect(app.audio.loaded).toMatchObject({ episode: { title: first.title }, status: 'waiting' })
    expect(app.audio.localCopy).toBe(storedAt(first.title))

    await tap(app, second.title)
    expect(app.audio.loaded).toMatchObject({ episode: { title: second.title } })
    expect(app.audio.localCopy).toBeNull()
  })

  it('gives the stored copy to the player when an episode paused in its stream is played on, in its place', async () => {
    const app = await renderShow()
    await tap(app, first.title)
    act(() => app.audio.playTo(750, 2712))
    await app.user.click(within(miniPlayer()).getByRole('button', { name: 'Pause' }))
    await download(app, first.title)
    expect(app.audio.localCopy).toBeNull()

    await app.user.click(within(miniPlayer()).getByRole('button', { name: 'Play' }))

    expect(app.audio.localCopy).toBe(storedAt(first.title))
    expect(app.audio.loaded).toMatchObject({ status: 'waiting', position: 750 })
  })

  it('moves on to the stored copy of the next queued episode, though it was downloaded after it was queued', async () => {
    const app = await renderShow()
    await chooseAction(app.user, row(first.title), 'Add to queue')
    await tap(app, second.title)
    act(() => app.audio.playTo(100, 3723))
    await waitFor(() => expect(app.audio.queue).toMatchObject([{ localCopy: null }]))
    await download(app, first.title)
    await waitFor(() => expect(app.audio.queue).toMatchObject([{ localCopy: storedAt(first.title) }]))

    await act(async () => app.audio.playToEnd())

    expect(app.audio.loaded).toMatchObject({ episode: { title: first.title }, status: 'waiting' })
    expect(app.audio.localCopy).toBe(storedAt(first.title))
  })
})

/** The app is closed. At its next launch, native audio starts from nothing, but the downloads are still there. */
function relaunch(app: Running): FakeNativeBridge {
  const native = app.native.endApp()
  app.unmount()
  return native
}

describe('opening TinCan with a downloaded episode left ready', () => {
  async function leaveReady() {
    const app = await renderShow()
    await download(app, first.title)
    await tap(app, first.title)
    act(() => app.audio.playTo(750, 2712))
    await app.user.click(within(miniPlayer()).getByRole('button', { name: 'Pause' }))
    return app
  }

  it('loads its stored copy, however long native code takes to say that there is one', async () => {
    const app = await leaveReady()
    const native = relaunch(app)
    const answer = native.downloads.holdReading()

    const next = await launch(app.data, native, app.device)
    expect(next.audio.loaded).toBeNull()
    await act(async () => answer())

    await waitFor(() => expect(next.audio.loaded).toMatchObject({ status: 'paused', position: 750 }))
    expect(next.audio.localCopy).toBe(storedAt(first.title))
    expect(next.audio.calls.filter((call) => call === 'load')).toHaveLength(1)
    expect(within(row(first.title)).getByText('Downloaded')).toBeInTheDocument()
  })

  it('plays it with no network and an expired session, with every control, and nothing asked of the network', async () => {
    const app = await leaveReady()
    const native = relaunch(app)
    fakeAuth(owner).expireSession()
    app.data.disconnect()
    app.device.goOffline()

    const next = await launch(app.data, native, app.device)
    expect(screen.getByText(/You’re offline/)).toBeInTheDocument()
    expect(screen.queryByLabelText('Password')).not.toBeInTheDocument()
    expect(within(row(first.title)).getByText('Downloaded')).toBeInTheDocument()
    await waitFor(() => expect(next.audio.loaded).toMatchObject({ status: 'paused', position: 750 }))
    expect(next.audio.localCopy).toBe(storedAt(first.title))

    await next.user.click(within(miniPlayer()).getByRole('button', { name: 'Play' }))
    expect(next.audio.localCopy).toBe(storedAt(first.title))
    act(() => next.audio.playTo(760, 2690))
    await next.user.click(within(miniPlayer()).getByRole('button', { name: new RegExp(first.title) }))
    await next.user.click(screen.getByRole('button', { name: 'Skip forward 30 seconds' }))
    expect(next.audio.loaded).toMatchObject({ status: 'playing', position: 790 })
    fireEvent.change(screen.getByRole('slider', { name: 'Seek' }), { target: { value: '1800' } })
    await waitFor(() => expect(next.audio.loaded?.position).toBe(1800))
    await next.user.click(screen.getByRole('button', { name: /Change speed/ }))
    fireEvent.change(screen.getByRole('slider', { name: 'Playback speed' }), { target: { value: '3' } })
    await waitFor(() => expect(next.audio.speed).toBe(3))
  })
})

describe('what native code says', () => {
  it('is passed over if something later has been said already', async () => {
    const app = await renderShow()
    await download(app, first.title)

    act(() => app.downloads.reportLate(first.title, { status: 'downloading', bytes: 400, url: undefined }))

    expect(within(row(first.title)).getByText('Downloaded')).toBeInTheDocument()
  })
})

describe('a download while the app is in the background', () => {
  it('carries on, and shows how far it got, or that it finished, on return', async () => {
    const app = await renderShow()
    await startDownload(app, first.title)
    await startDownload(app, second.title)

    await setVisibility(app, 'hidden')
    app.downloads.finish(first.title)
    app.downloads.arrive(second.title, 600, 1000)
    expect(within(row(first.title)).queryByText('Downloaded')).not.toBeInTheDocument()
    await setVisibility(app, 'visible')

    expect(within(row(first.title)).getByText('Downloaded')).toBeInTheDocument()
    expect(within(row(second.title)).getByText('60%')).toBeInTheDocument()
    expect(app.downloads.started).toHaveLength(2)
  })

  it('that iOS gave up on is resumed on return, from what was kept', async () => {
    const app = await renderShow()
    await startDownload(app, first.title)
    act(() => app.downloads.arrive(first.title, 400, 1000))

    await setVisibility(app, 'hidden')
    app.downloads.interrupt(first.title, 350)
    expect(app.downloads.started).toHaveLength(1)
    await setVisibility(app, 'visible')

    expect(app.downloads.started).toHaveLength(2)
    expect(app.downloads.of(first.title)).toMatchObject({ status: 'downloading', bytes: 350 })
    expect(within(row(first.title)).getByText('35%')).toBeInTheDocument()
    expect(within(row(first.title)).queryByText('Download interrupted')).not.toBeInTheDocument()
    act(() => app.downloads.finish(first.title))
    expect(within(row(first.title)).getByText('Downloaded')).toBeInTheDocument()
  })
})

describe('a download that iOS gives up on while the app is open', () => {
  it('is resumed at once while it gets further each time, and then waits to be resumed', async () => {
    const app = await renderShow()
    await startDownload(app, first.title)
    await act(async () => app.downloads.arrive(first.title, 400, 1000))

    await act(async () => app.downloads.interrupt(first.title, 400))
    expect(app.downloads.started).toHaveLength(2)
    expect(within(row(first.title)).getByText('40%')).toBeInTheDocument()
    await act(async () => app.downloads.interrupt(first.title, 700))
    expect(app.downloads.started).toHaveLength(3)

    await act(async () => app.downloads.interrupt(first.title, 700))
    expect(app.downloads.started).toHaveLength(3)
    expect(within(row(first.title)).getByText('Download interrupted')).toBeInTheDocument()
    expect(within(row(first.title)).getByText('70%')).toBeInTheDocument()

    await app.user.click(within(row(first.title)).getByRole('button', { name: 'Resume download' }))
    expect(app.downloads.started).toHaveLength(4)
    expect(within(row(first.title)).queryByText('Download interrupted')).not.toBeInTheDocument()
  })

  it('is resumed when the network returns', async () => {
    const app = await renderShow()
    await startDownload(app, first.title)
    act(() => app.downloads.arrive(first.title, 400, 1000))
    act(() => app.device.goOffline())

    await act(async () => app.downloads.interrupt(first.title, 400))
    expect(app.downloads.started).toHaveLength(1)
    expect(within(row(first.title)).getByText('Download interrupted')).toBeInTheDocument()

    await act(async () => app.device.goOnline())
    expect(app.downloads.started).toHaveLength(2)
    expect(within(row(first.title)).getByText('40%')).toBeInTheDocument()
  })

  it('is not started over by itself when iOS could keep none of it, until the app is next opened', async () => {
    const app = await renderShow()
    await startDownload(app, first.title)
    await act(async () => app.downloads.arrive(first.title, 400, 1000))

    await act(async () => app.downloads.interrupt(first.title, 0))

    expect(app.downloads.started).toHaveLength(1)
    expect(within(row(first.title)).getByRole('button', { name: 'Resume download' })).toBeInTheDocument()
    await setVisibility(app, 'hidden')
    await setVisibility(app, 'visible')
    expect(app.downloads.started).toHaveLength(2)
  })
})

describe('a download still running', () => {
  it('is shown by a page that iOS has loaded again, and not started again', async () => {
    const app = await renderShow()
    await startDownload(app, first.title)
    app.native.endPage()
    app.unmount()
    app.downloads.arrive(first.title, 600, 1000)

    const next = await launch(app.data, app.native, app.device)

    expect(await within(row(first.title)).findByText('60%')).toBeInTheDocument()
    act(() => next.downloads.finish(first.title))
    expect(within(row(first.title)).getByText('Downloaded')).toBeInTheDocument()
    expect(next.downloads.started).toHaveLength(1)
  })

  it('is shown after signing out and back in, as what is stored is', async () => {
    const app = await renderShow()
    await download(app, second.title)
    await startDownload(app, first.title)
    await openLibrary(app.user)
    await chooseLibraryAction(app.user, 'Sign out')
    await screen.findByLabelText('Password')
    act(() => app.downloads.arrive(first.title, 600, 1000))

    await app.user.type(screen.getByLabelText('Email'), owner.email)
    await app.user.type(screen.getByLabelText('Password'), owner.password)
    await app.user.click(screen.getByRole('button', { name: 'Sign in' }))
    await openShow(app.user)

    expect(within(row(first.title)).getByText('60%')).toBeInTheDocument()
    expect(within(row(second.title)).getByText('Downloaded')).toBeInTheDocument()
    await tap(app, second.title)
    expect(app.audio.localCopy).toBe(storedAt(second.title))
  })
})

describe('removing a download', () => {
  const openDownloads = (app: Running) =>
    app.user.click(within(screen.getByRole('navigation', { name: 'Sections' })).getByRole('button', { name: 'Downloads' }))

  it('forgets it, and streams the episode from then on', async () => {
    const app = await renderShow()
    await download(app, first.title)
    await openDownloads(app)

    await app.user.click(await screen.findByRole('button', { name: 'Delete download' }))
    expect(screen.getByText('Nothing is downloaded to this device.')).toBeInTheDocument()
    expect(app.downloads.of(first.title)).toBeUndefined()

    await openShow(app.user)
    await tap(app, first.title)
    expect(app.audio.localCopy).toBeNull()
  })

  it('keeps showing it, and its copy, if it could not be removed', async () => {
    const app = await renderShow()
    await download(app, first.title)
    await openDownloads(app)
    app.downloads.refuseNext('remove')

    await app.user.click(await screen.findByRole('button', { name: 'Delete download' }))

    expect(screen.getByRole('button', { name: 'Delete download' })).toBeInTheDocument()
    expect(app.log.lines().join('\n')).toMatch(/download not removed: UNAVAILABLE/)
    await openShow(app.user)
    await tap(app, first.title)
    expect(app.audio.localCopy).toBe(storedAt(first.title))
  })
})

describe('downloads that can’t be read', () => {
  it('don’t keep an episode from playing, and are read again on return', async () => {
    const app = await renderShow()
    await download(app, first.title)
    const native = relaunch(app)
    native.downloads.unreadable(true)

    const next = await launch(app.data, native, app.device)
    expect(within(row(first.title)).queryByText('Downloaded')).not.toBeInTheDocument()
    expect(next.log.lines().join('\n')).toMatch(/downloads not read: UNAVAILABLE/)
    await tap(next, second.title)
    expect(next.audio.loaded).toMatchObject({ episode: { title: second.title }, status: 'waiting' })

    native.downloads.unreadable(false)
    await setVisibility(next, 'hidden')
    await setVisibility(next, 'visible')
    expect(within(row(first.title)).getByText('Downloaded')).toBeInTheDocument()
  })
})
