import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it } from 'vitest'
import { App } from './App'
import { fakeAuth, type FakeDataApi, fakeDataApi, FakeDevice, fakeIphoneServices, FakeNativeBridge } from './test/fakes'
import { storedAt } from './test/fakeNativeDownloads'
import { chooseAction, chooseLibraryAction, openActions } from './test/ui'

// Managing downloads in the iPhone app, over a fake of its native code and of
// iOS's background downloads: what is stored, freeing it, and what is found
// when TinCan is opened.

const owner = { email: 'owner@example.com', password: 'correct horse battery' }
const show = { title: 'The Example Show' }
const other = { title: 'Another Show' }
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
const elsewhere = {
  title: 'Elsewhere 1: Hello',
  publishedAt: '2026-11-05T08:00:00.000Z',
  durationSeconds: 1800,
  enclosureUrl: 'https://media.example.com/other/1.mp3',
}

type User = ReturnType<typeof userEvent.setup>
type Running = Awaited<ReturnType<typeof launch>>

/** Two shows, and nothing downloaded. */
async function setUp() {
  const data = fakeDataApi()
  data.ingest(data.seedPodcast('https://feeds.example.com/show.xml', show), [first, second])
  data.ingest(data.seedPodcast('https://feeds.example.com/other.xml', other), [elsewhere])
  await fakeAuth(owner).signIn(owner.email, owner.password)
  return launch(data)
}

/** Opens the app, already signed in. */
async function launch(data: FakeDataApi, native = new FakeNativeBridge(), device = new FakeDevice()) {
  const services = fakeIphoneServices({ auth: fakeAuth(owner, { device }), data, native, device })
  const { unmount } = render(<App services={services} />)
  await screen.findByRole('navigation', { name: 'Sections' })
  const { audio, downloads } = native
  return { data, native, audio, downloads, device, user: userEvent.setup(), unmount }
}

/** The app is closed, with its downloads still on the phone. Something can then happen before it is opened again. */
function close(app: Running) {
  const native = app.native.endApp()
  app.unmount()
  return { downloads: native.downloads, open: () => launch(app.data, native, app.device) }
}

/** Opens the show's page, from wherever the listener is. */
async function openShow(user: User, title = show.title) {
  if (screen.queryByRole('heading', { level: 1, name: title })) return
  const sections = within(screen.getByRole('navigation', { name: 'Sections' }))
  await user.click(sections.getByRole('button', { name: 'Library' }))
  // The mini player names the show too.
  const podcasts = await screen.findByRole('list', { name: 'Podcasts' })
  await user.click(within(podcasts).getByRole('button', { name: new RegExp(title) }))
  await screen.findByRole('list', { name: 'Episodes' })
}

async function openDownloads(user: User) {
  const sections = within(screen.getByRole('navigation', { name: 'Sections' }))
  await user.click(sections.getByRole('button', { name: 'Downloads' }))
  await screen.findByRole('heading', { level: 1, name: 'Downloads' })
}

/** The episode's entry in whichever list on screen holds it. */
function row(title: string) {
  const item = screen.getAllByRole('listitem').find((li) => within(li).queryByRole('heading', { name: title }))
  if (!item) throw new Error(`No episode "${title}" on screen`)
  return item
}

/** The titles in a list on the downloads screen, or none if it isn't shown. */
function titlesIn(name: string) {
  const list = screen.queryByRole('list', { name })
  return list ? within(list).getAllByRole('listitem').map((li) => within(li).getByRole('heading').textContent) : []
}

async function startDownload({ user }: Running, title: string, showTitle = show.title) {
  await openShow(user, showTitle)
  await chooseAction(user, row(title), 'Download')
}

/** Downloads the whole episode, of this many bytes. */
async function download(app: Running, title: string, bytes: number, showTitle = show.title) {
  await startDownload(app, title, showTitle)
  act(() => app.downloads.finish(title, bytes))
}

const pressIn = (title: string, name: string, user: User) =>
  user.click(within(row(title)).getByRole('button', { name }))

const miniPlayer = () => screen.queryByRole('region', { name: 'Mini player' })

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

describe('a downloaded episode whose file has gone from the phone', () => {
  async function openedWithoutFiles() {
    const app = await setUp()
    await download(app, first.title, 1000)
    await download(app, second.title, 2500)
    const closed = close(app)
    closed.downloads.lose(first.title)
    closed.downloads.lose(second.title)
    return closed.open()
  }

  it('has no badge at the next launch, says that its download has gone, and streams', async () => {
    const app = await openedWithoutFiles()
    await openShow(app.user)

    expect(within(row(first.title)).getByText(/download is no longer on this device/i)).toBeInTheDocument()
    expect(within(row(first.title)).queryByText('Downloaded')).not.toBeInTheDocument()

    await pressIn(first.title, first.title, app.user)
    expect(app.audio.loaded).toMatchObject({ episode: { title: first.title } })
    expect(app.audio.localCopy).toBeNull()
  })

  it('is lost on the downloads screen, using no space, until it is downloaded again or dismissed', async () => {
    const app = await openedWithoutFiles()
    await openDownloads(app.user)
    expect(titlesIn('Lost downloads')).toEqual([first.title, second.title])
    expect(titlesIn('Downloaded episodes')).toEqual([])
    expect(screen.getByText('0.0 KB used on this device')).toBeInTheDocument()

    await pressIn(first.title, 'Download again', app.user)
    expect(titlesIn('Downloads in progress')).toEqual([first.title])
    act(() => app.downloads.finish(first.title, 1000))
    expect(titlesIn('Downloaded episodes')).toEqual([first.title])

    await pressIn(second.title, 'Dismiss', app.user)
    expect(titlesIn('Lost downloads')).toEqual([])
    const next = await close(app).open()
    await openDownloads(next.user)
    expect(titlesIn('Lost downloads')).toEqual([])
    expect(titlesIn('Downloaded episodes')).toEqual([first.title])
  })
})

describe('the downloads screen', () => {
  it('lists what is stored and what is on its way, with each size and the space used', async () => {
    const app = await setUp()
    await openDownloads(app.user)
    expect(screen.getByText('Nothing is downloaded to this device.')).toBeInTheDocument()

    await download(app, first.title, 1000)
    await download(app, elsewhere.title, 2500, other.title)
    await startDownload(app, second.title)
    act(() => app.downloads.arrive(second.title, 400, 1000))
    await openDownloads(app.user)

    expect(titlesIn('Downloaded episodes')).toEqual([first.title, elsewhere.title])
    expect(within(row(first.title)).getByText('1.0 KB')).toBeInTheDocument()
    expect(within(row(elsewhere.title)).getByText('2.5 KB')).toBeInTheDocument()
    expect(within(row(elsewhere.title)).getByText(other.title)).toBeInTheDocument()
    expect(titlesIn('Downloads in progress')).toEqual([second.title])
    expect(within(row(second.title)).getByText('40%')).toBeInTheDocument()
    expect(screen.getByText('3.9 KB used on this device')).toBeInTheDocument()

    act(() => app.downloads.finish(second.title, 1000))
    expect(titlesIn('Downloaded episodes')).toEqual([first.title, elsewhere.title, second.title])
    expect(screen.getByText('4.5 KB used on this device')).toBeInTheDocument()
  })

  it('shows the same at the next launch, and plays a stored copy from there', async () => {
    const app = await setUp()
    await download(app, first.title, 1000)

    const next = await close(app).open()
    await openDownloads(next.user)
    expect(screen.getByText('1.0 KB used on this device')).toBeInTheDocument()
    await pressIn(first.title, first.title, next.user)

    expect(next.audio.localCopy).toBe(storedAt(first.title))
  })
})

describe('cancelling a download', () => {
  it('stops it and keeps nothing of it, whatever was still on its way', async () => {
    const app = await setUp()
    await startDownload(app, first.title)
    act(() => app.downloads.arrive(first.title, 400, 1000))
    const report = app.downloads.delayReport()
    await openDownloads(app.user)

    await pressIn(first.title, 'Cancel download', app.user)
    act(() => report())

    expect(screen.getByText('Nothing is downloaded to this device.')).toBeInTheDocument()
    expect(app.downloads.of(first.title)).toBeUndefined()
    expect(app.downloads.running()).toEqual([])
    await openShow(app.user)
    expect(within(row(first.title)).queryByRole('progressbar')).not.toBeInTheDocument()
    await openActions(app.user, row(first.title))
    expect(within(row(first.title)).getByRole('button', { name: 'Download' })).toBeInTheDocument()
  })

  it('works on one that was interrupted, which is then not resumed', async () => {
    const app = await setUp()
    await startDownload(app, first.title)
    act(() => app.device.goOffline())
    act(() => app.downloads.interrupt(first.title, 400))
    await openDownloads(app.user)
    expect(within(row(first.title)).getByText('Download interrupted')).toBeInTheDocument()

    await pressIn(first.title, 'Cancel download', app.user)
    await act(async () => app.device.goOnline())
    const next = await close(app).open()

    expect(next.downloads.started).toHaveLength(1)
    await openDownloads(next.user)
    expect(screen.getByText('Nothing is downloaded to this device.')).toBeInTheDocument()
  })

  it('isn’t undone by whatever would resume it meanwhile', async () => {
    const app = await setUp()
    await startDownload(app, first.title)
    await startDownload(app, second.title)
    act(() => app.device.goOffline())
    act(() => app.downloads.interrupt(first.title, 400))
    await act(async () => app.device.goOnline())
    expect(app.downloads.started).toHaveLength(3)
    const removed = app.downloads.holdRemoving()
    await openDownloads(app.user)
    await pressIn(first.title, 'Cancel download', app.user)
    await pressIn(second.title, 'Cancel download', app.user)

    await act(async () => {
      app.downloads.interrupt(first.title, 900)
      app.downloads.cannotGoOn(second.title)
    })
    await act(async () => app.device.goOnline())
    await act(async () => removed())

    expect(app.downloads.started).toHaveLength(3)
    expect(screen.getByText('Nothing is downloaded to this device.')).toBeInTheDocument()
  })

  it('doesn’t stop it being asked for again at once', async () => {
    const app = await setUp()
    await startDownload(app, first.title)
    act(() => app.device.goOffline())
    act(() => app.downloads.interrupt(first.title, 400))
    const removed = app.downloads.holdRemoving()
    await openDownloads(app.user)
    await pressIn(first.title, 'Cancel download', app.user)

    await pressIn(first.title, 'Resume download', app.user)
    await act(async () => removed())

    expect(app.downloads.of(first.title)).toMatchObject({ status: 'downloading', bytes: 0 })
    expect(titlesIn('Downloads in progress')).toEqual([first.title])
  })
})

describe('deleting a download', () => {
  it('frees its space and takes its badge away, for good, leaving the others', async () => {
    const app = await setUp()
    await download(app, first.title, 1000)
    await download(app, second.title, 2500)
    await openDownloads(app.user)

    await pressIn(first.title, 'Delete download', app.user)

    expect(titlesIn('Downloaded episodes')).toEqual([second.title])
    expect(screen.getByText('2.5 KB used on this device')).toBeInTheDocument()
    const next = await close(app).open()
    await openShow(next.user)
    expect(within(row(first.title)).queryByText('Downloaded')).not.toBeInTheDocument()
    expect(within(row(second.title)).getByText('Downloaded')).toBeInTheDocument()
  })

  it('stops the episode first if it is the one loaded, as it may be playing its copy', async () => {
    const app = await setUp()
    await download(app, first.title, 1000)
    await openDownloads(app.user)
    await pressIn(first.title, first.title, app.user)
    expect(miniPlayer()).toBeInTheDocument()
    let playing: unknown
    app.downloads.whenRemoving(() => (playing = app.audio.loaded))

    await pressIn(first.title, 'Delete download', app.user)

    expect(playing).toBeNull()
    expect(miniPlayer()).not.toBeInTheDocument()
  })

  it('has a queued episode streamed, even while its copy is still being deleted', async () => {
    const app = await setUp()
    await download(app, first.title, 1000)
    await chooseAction(app.user, row(first.title), 'Add to queue')
    await pressIn(second.title, second.title, app.user)
    act(() => app.audio.playTo(100, 3723))
    const removed = app.downloads.holdRemoving()
    await openDownloads(app.user)
    expect(app.audio.queue).toMatchObject([{ localCopy: storedAt(first.title) }])
    await pressIn(first.title, 'Delete download', app.user)
    await waitFor(() => expect(app.audio.queue).toMatchObject([{ localCopy: null }]))

    await act(async () => app.audio.playToEnd())

    expect(app.audio.loaded).toMatchObject({ episode: { title: first.title } })
    expect(app.audio.localCopy).toBeNull()
    await act(async () => removed())
  })
})

describe('unsubscribing from a podcast', () => {
  it('removes all that is stored or on its way of its episodes, and nothing else', async () => {
    const app = await setUp()
    await download(app, elsewhere.title, 2500, other.title)
    await download(app, first.title, 1000)
    await startDownload(app, second.title)
    act(() => app.downloads.arrive(second.title, 400, 1000))
    await pressIn(first.title, first.title, app.user)

    await app.user.click(screen.getByRole('button', { name: 'Unsubscribe' }))
    await app.user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Unsubscribe' }))

    await waitFor(() => expect(app.downloads.of(first.title)).toBeUndefined())
    expect(app.downloads.of(second.title)).toBeUndefined()
    expect(app.downloads.running()).toEqual([])
    expect(miniPlayer()).not.toBeInTheDocument()
    await openDownloads(app.user)
    expect(titlesIn('Downloaded episodes')).toEqual([elsewhere.title])
    expect(titlesIn('Downloads in progress')).toEqual([])
    expect(screen.getByText('2.5 KB used on this device')).toBeInTheDocument()
  })

  it('removes one that failed too, and one whose file had gone', async () => {
    const app = await setUp()
    await download(app, first.title, 1000)
    act(() => app.downloads.lose(first.title))
    await startDownload(app, second.title)
    act(() => app.downloads.fail(second.title, 'unavailable'))

    await app.user.click(screen.getByRole('button', { name: 'Unsubscribe' }))
    await app.user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Unsubscribe' }))

    await waitFor(() => expect(app.downloads.of(first.title)).toBeUndefined())
    expect(app.downloads.of(second.title)).toBeUndefined()
  })
})

describe('opening TinCan after it was closed with a download under way', () => {
  async function closedPartWay() {
    const app = await setUp()
    await startDownload(app, first.title)
    act(() => app.downloads.arrive(first.title, 400, 1000))
    return close(app)
  }

  it('finds that it has finished, if iOS reported that first', async () => {
    const closed = await closedPartWay()
    closed.downloads.finish(first.title, 1000)

    const app = await closed.open()
    await openShow(app.user)

    expect(within(row(first.title)).getByText('Downloaded')).toBeInTheDocument()
    expect(app.downloads.started).toHaveLength(1)
  })

  it('finds that it has finished, if iOS reports that only once TinCan is open', async () => {
    const closed = await closedPartWay()
    const reported = closed.downloads.awaitReports()

    const app = await closed.open()
    await openShow(app.user)
    expect(within(row(first.title)).getByText('40%')).toBeInTheDocument()
    act(() => app.downloads.finish(first.title, 1000))
    await act(async () => reported())

    expect(within(row(first.title)).getByText('Downloaded')).toBeInTheDocument()
    expect(app.downloads.started).toHaveLength(1)
  })

  it('resumes one that was cut off, from what iOS kept, but only once iOS has had time to report', async () => {
    const closed = await closedPartWay()
    closed.downloads.interrupt(first.title, 350)
    const reported = closed.downloads.awaitReports()

    const app = await closed.open()
    await openShow(app.user)
    expect(within(row(first.title)).getByText('Download interrupted')).toBeInTheDocument()
    expect(app.downloads.started).toHaveLength(1)
    await act(async () => reported())

    expect(app.downloads.started).toHaveLength(2)
    expect(app.downloads.of(first.title)).toMatchObject({ status: 'downloading', bytes: 350 })
    expect(within(row(first.title)).getByText('35%')).toBeInTheDocument()
    act(() => app.downloads.finish(first.title, 1000))
    expect(within(row(first.title)).getByText('Downloaded')).toBeInTheDocument()
  })

  it('waits for that though the network returns meanwhile', async () => {
    const closed = await closedPartWay()
    closed.downloads.interrupt(first.title, 350)
    const reported = closed.downloads.awaitReports()
    const app = await closed.open()
    act(() => app.device.goOffline())

    await act(async () => app.device.goOnline())
    expect(app.downloads.started).toHaveLength(1)
    await act(async () => reported())

    expect(app.downloads.started).toHaveLength(2)
  })

  it('resumes it though something later was reported before how things stood as it opened', async () => {
    const closed = await closedPartWay()
    closed.downloads.interrupt(first.title, 350)
    const answer = closed.downloads.holdAnswer()
    const app = await closed.open()

    act(() => app.downloads.lose(first.title))
    act(() => app.downloads.interrupt(first.title, 350))
    expect(app.downloads.started).toHaveLength(1)
    await act(async () => answer())

    expect(app.downloads.started).toHaveLength(2)
  })

  it('starts one again by itself if iOS can’t go on from what it kept, but only once', async () => {
    const closed = await closedPartWay()
    closed.downloads.interrupt(first.title, 350)
    const app = await closed.open()
    expect(app.downloads.started).toHaveLength(2)

    await act(async () => app.downloads.cannotGoOn(first.title))
    expect(app.downloads.started).toHaveLength(3)
    expect(app.downloads.of(first.title)).toMatchObject({ status: 'downloading', bytes: 0 })

    await act(async () => app.downloads.interrupt(first.title, 0))
    expect(app.downloads.started).toHaveLength(3)
  })

  it('starts one again that iOS kept none of, and says nothing of, but only once', async () => {
    const closed = await closedPartWay()
    const reported = closed.downloads.awaitReports()

    const app = await closed.open()
    expect(app.downloads.started).toHaveLength(1)
    await act(async () => {
      app.downloads.interrupt(first.title, 0)
      reported()
    })
    expect(app.downloads.started).toHaveLength(2)

    await act(async () => app.downloads.interrupt(first.title, 0))
    expect(app.downloads.started).toHaveLength(2)
    await openDownloads(app.user)
    expect(within(row(first.title)).getByRole('button', { name: 'Resume download' })).toBeInTheDocument()
  })

  it('leaves one that failed to the listener', async () => {
    const closed = await closedPartWay()
    closed.downloads.fail(first.title, 'unavailable')

    const app = await closed.open()
    await openShow(app.user)

    expect(within(row(first.title)).getByRole('button', { name: 'Try again' })).toBeInTheDocument()
    expect(app.downloads.started).toHaveLength(1)
  })

  it('resumes it only once the listener is signed in', async () => {
    const app = await setUp()
    await startDownload(app, first.title)
    const sections = within(screen.getByRole('navigation', { name: 'Sections' }))
    await app.user.click(sections.getByRole('button', { name: 'Library' }))
    await chooseLibraryAction(app.user, 'Sign out')
    await screen.findByLabelText('Password')
    const { native, data, device } = app
    const phone = native.endApp()
    app.unmount()
    phone.downloads.interrupt(first.title, 350)
    render(<App services={fakeIphoneServices({ auth: fakeAuth(owner, { device }), data, native: phone, device })} />)
    await screen.findByLabelText('Password')
    expect(phone.downloads.started).toHaveLength(1)

    await app.user.type(screen.getByLabelText('Email'), owner.email)
    await app.user.type(screen.getByLabelText('Password'), owner.password)
    await app.user.click(screen.getByRole('button', { name: 'Sign in' }))

    await waitFor(() => expect(phone.downloads.started).toHaveLength(2))
  })
})

describe('coming back to TinCan', () => {
  it('waits for iOS to report on a download with nothing running before it resumes any', async () => {
    const app = await setUp()
    await startDownload(app, first.title)
    await startDownload(app, second.title)
    await setVisibility(app, 'hidden')
    app.downloads.interrupt(first.title, 0)
    const reported = app.downloads.awaitReports()

    await setVisibility(app, 'visible')
    expect(app.downloads.started).toHaveLength(2)
    await act(async () => {
      app.downloads.interrupt(second.title, 0)
      reported()
    })

    expect(app.downloads.started.slice(2).map(({ title }) => title).sort()).toEqual([first.title, second.title])
  })
})
