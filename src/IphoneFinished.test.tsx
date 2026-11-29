import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { App } from './App'
import type { EpisodeStateChange } from './services'
import {
  fakeAuth,
  type FakeDataApi,
  fakeDataApi,
  FakeDevice,
  fakeIphoneServices,
  FakeNativeBridge,
  fakeWebServices,
} from './test/fakes'
import type { FakeNativeAudio } from './test/fakeNativeAudio'
import { chooseAction, chooseLibraryAction, openLibrary } from './test/ui'

// Episodes that end, or are taken from the queue, while the iPhone's
// JavaScript is stopped. Native code stores each as it happens, so it outlasts
// the app too. Times are on one day, and held still.

const owner = { email: 'owner@example.com', password: 'correct horse battery' }
const show = { title: 'The Example Show', artworkUrl: 'https://cdn.example.com/show/artwork.jpg' }
const episode = (title: string, day: number) => ({
  title,
  publishedAt: `2026-11-${String(day).padStart(2, '0')}T08:00:00.000Z`,
  durationSeconds: 3600,
  enclosureUrl: `https://media.example.com/${title}.mp3`,
})
const titles = ['One', 'Two', 'Three', 'Four']

const at = (time: string) => Date.parse(`2026-11-29T${time}:00.000Z`)
const setTime = (time: string) => vi.setSystemTime(at(time))

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  setTime('09:00')
})

afterEach(() => {
  Reflect.deleteProperty(document, 'visibilityState')
  vi.useRealTimers()
})

type User = ReturnType<typeof userEvent.setup>
type Phone = { data: FakeDataApi; device: FakeDevice; native: FakeNativeBridge }

/** A backend holding one show with four episodes, with the owner signed in, and an iPhone. */
async function setUp() {
  const data = fakeDataApi()
  const podcastId = data.seedPodcast('https://feeds.example.com/show.xml', show)
  const ids = data.ingest(podcastId, titles.map((title, index) => episode(title, index + 1)))
  await fakeAuth(owner).signIn(owner.email, owner.password)
  const idOf = (title: string) => ids[titles.indexOf(title)]
  return {
    data,
    podcastId,
    idOf,
    native: new FakeNativeBridge(),
    device: new FakeDevice(),
    saved: (title: string) => data.savedState(idOf(title)),
    /** A change saved on another device at this time. */
    saveElsewhere: (time: string, title: string, change: EpisodeStateChange) =>
      act(async () => {
        await data.anotherDevice().saveEpisodeState(idOf(title), podcastId, change, new Date(at(time)).toISOString())
      }),
  }
}

/** Launches the app, or loads its page again, and opens the show. */
async function launch({ data, device, native }: Phone) {
  const services = fakeIphoneServices({ auth: fakeAuth(owner), data, native, device })
  const { unmount } = render(<App services={services} />)
  const user = userEvent.setup()
  await openShow(user)
  return { audio: native.audio, player: services.player, user, unmount }
}

async function openShow(user: User) {
  await openLibrary(user)
  // The mini player names the show too.
  const podcasts = await screen.findByRole('list', { name: 'Podcasts' })
  await user.click(within(podcasts).getByRole('button', { name: /The Example Show/ }))
  await screen.findByRole('list', { name: 'Episodes' })
}

function row(title: string, list = 'Episodes') {
  const items = within(screen.getByRole('list', { name: list })).getAllByRole('listitem')
  return items.find((item) => within(item).queryByRole('heading', { name: title }))!
}

const tap = (user: User, title: string) => user.click(within(row(title)).getByRole('button', { name: title }))
const addToQueue = (user: User, title: string) => chooseAction(user, row(title), 'Add to queue')

/** Launches the app with the other episodes queued, and the first playing at 1:40. */
async function launchAndPlay(phone: Phone, queue = ['Two', 'Three', 'Four']) {
  const app = await launch(phone)
  for (const title of queue) await addToQueue(app.user, title)
  await tap(app.user, 'One')
  await act(async () => app.audio.playTo(100, 3600))
  await waitFor(() => expect(queued(phone)).toEqual(queue))
  return app
}

const miniPlayer = () => screen.getByRole('region', { name: 'Mini player' })

/** The titles that native code has queued, in order. */
const queued = ({ native }: Phone) => native.audio.queue.map(({ episode }) => episode.title)

/** What every screen shows after `finishTwoLocked`. The show is open, and is again afterwards. */
async function checkScreens(user: User) {
  expect(await within(row('One')).findByText('Played')).toBeInTheDocument()
  expect(within(row('Two')).getByText('Played')).toBeInTheDocument()
  expect(await within(row('Three')).findByText('55 min left')).toBeInTheDocument()

  await user.click(screen.getByRole('button', { name: 'Queue' }))
  const queue = await screen.findByRole('list', { name: 'Queued episodes' })
  expect(within(queue).getAllByRole('heading').map((heading) => heading.textContent)).toEqual(['Four'])

  await openLibrary(user)
  await user.click(screen.getByRole('tab', { name: 'In Progress' }))
  const inProgress = await screen.findByRole('list', { name: 'In progress' })
  expect(within(inProgress).getAllByRole('heading').map((heading) => heading.textContent)).toEqual(['Three'])
}

/** The app goes to the background, where JavaScript is stopped, or comes back. */
function setVisibility({ native }: Phone, state: 'hidden' | 'visible') {
  // Native code is told first, as it is on the phone.
  native.audio.background(state === 'hidden')
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: state })
  return act(async () => void document.dispatchEvent(new Event('visibilitychange')))
}

/**
 * Locks the phone with the first episode playing and the rest queued. It ends
 * at 10:00, the second at 11:00, and the third plays to 5:00. It is then 12:00.
 */
async function finishTwoLocked(phone: Phone) {
  const app = await launchAndPlay(phone)
  await setVisibility(phone, 'hidden')
  setTime('10:00')
  act(() => {
    app.audio.playToEnd()
    app.audio.playTo(5, 3600)
  })
  setTime('11:00')
  act(() => {
    app.audio.playToEnd()
    app.audio.playTo(300, 3600)
  })
  setTime('12:00')
  return app
}

/** The app ends, in whatever way, and whatever else happens before it is opened again. */
function endApp<T extends Phone>(phone: T, app: { unmount: () => void }): T {
  const native = phone.native.endApp()
  app.unmount()
  Reflect.deleteProperty(document, 'visibilityState')
  return { ...phone, native }
}

describe('episodes that finished while the phone was locked', () => {
  it('are played and out of the queue, with their own times, though the app ended first', async () => {
    const before = await setUp()
    const phone = endApp(before, await finishTwoLocked(before))
    // After the first ended and the second started, and before the second ended and the third started.
    for (const title of ['One', 'Two', 'Three']) await phone.saveElsewhere('10:30', title, { played: false, queueOrder: 7 })

    await launch(phone)

    await waitFor(() => expect(phone.native.changes.stored).toEqual([]))
    expect(phone.saved('One')).toMatchObject({ played: false, queueOrder: 7 })
    expect(phone.saved('Two')).toMatchObject({ played: true, positionSeconds: 3600, queueOrder: 7 })
    expect(phone.saved('Three')).toMatchObject({ played: false, positionSeconds: 300, queueOrder: null })
    expect(phone.saved('Four')).toMatchObject({ queueOrder: expect.any(Number) })
  })
  it('are right on every screen as soon as the app opens, and in the web app once they are sent', async () => {
    const before = await setUp()
    const phone = endApp(before, await finishTwoLocked(before))

    const app = await launch(phone)
    await checkScreens(app.user)
    expect(queued(phone)).toEqual(['Four'])
    await waitFor(() => expect(phone.native.changes.stored).toEqual([]))
    app.unmount()

    const services = fakeWebServices({ auth: fakeAuth(owner), data: phone.data.anotherDevice() })
    render(<App services={services} />)
    const user = userEvent.setup()
    await openShow(user)
    await checkScreens(user)
  })

  it('are right with no network too, and saved when it returns', async () => {
    const before = await setUp()
    const phone = endApp(before, await finishTwoLocked(before))
    phone.data.goOffline()

    await launch(phone)
    expect(await within(row('One')).findByText('Played')).toBeInTheDocument()
    expect(within(row('Two')).getByText('Played')).toBeInTheDocument()
    expect(within(row('Three')).getByText('55 min left')).toBeInTheDocument()
    await waitFor(() => expect(queued(phone)).toEqual(['Four']))

    phone.data.goOnline()
    act(() => phone.device.goOnline())

    await waitFor(() => expect(phone.native.changes.stored).toEqual([]))
    expect(phone.saved('Two')).toMatchObject({ played: true, queueOrder: null })
    expect(phone.saved('Three')).toMatchObject({ positionSeconds: 300, queueOrder: null })
  })

  it('are saved in the order they happened, each with its own time', async () => {
    const before = await setUp()
    const phone = endApp(before, await finishTwoLocked(before))
    const { saveEpisodeState } = phone.data
    const saves: [title: string, change: EpisodeStateChange, time: string][] = []
    phone.data.saveEpisodeState = (id, podcastId, change, changedAt) => {
      saves.push([titles.find((title) => phone.idOf(title) === id)!, change, changedAt.slice(11, 16)])
      return saveEpisodeState(id, podcastId, change, changedAt)
    }

    await launch(phone)

    await waitFor(() => expect(phone.native.changes.stored).toEqual([]))
    const savesOf = (title: string) => saves.filter(([of]) => of === title).map(([, ...save]) => save)
    expect(savesOf('One')).toEqual([[{ positionSeconds: 3600, played: true }, '10:00']])
    expect(savesOf('Two')).toEqual([
      [{ queueOrder: null }, '10:00'],
      [{ positionSeconds: 3600, played: true }, '11:00'],
    ])
    expect(savesOf('Three')).toEqual([
      [{ queueOrder: null }, '11:00'],
      [{ positionSeconds: 300 }, '11:00'],
    ])
    // Of different episodes, the first of each.
    expect(saves.slice(0, 3).map(([title]) => title)).toEqual(['One', 'Two', 'Three'])
  })
})

describe('an episode that finished', () => {
  /** Native code stores a change to the first episode, made at this time. */
  function store({ native, podcastId, idOf }: Awaited<ReturnType<typeof setUp>>, time: string, kind: 'position' | 'finished', position: number) {
    native.changes.store({ kind, at: at(time), episodeId: idOf('One'), podcastId, position })
  }

  it.each([
    ['before', ['before', 'finished', 'after']],
    ['after', ['after', 'finished', 'before']],
    ['between', ['before', 'after', 'finished']],
  ])('stays played whatever place from before or after that was stored %s it', async (_, order) => {
    const phone = await setUp()
    const changes = {
      before: () => store(phone, '10:00', 'position', 3590),
      finished: () => store(phone, '10:01', 'finished', 3600),
      after: () => store(phone, '10:02', 'position', 0),
    }
    for (const change of order) {
      changes[change as keyof typeof changes]()
      // Or it would replace the place before it.
      phone.native.changes.store({ kind: 'position', at: at('10:00'), episodeId: phone.idOf('Two'), podcastId: phone.podcastId, position: 1 })
    }
    setTime('11:00')

    await launch(phone)

    await waitFor(() => expect(phone.native.changes.stored).toEqual([]))
    expect(phone.saved('One')).toMatchObject({ played: true, positionSeconds: 0 })
    expect(await within(row('One')).findByText('Played')).toBeInTheDocument()
  })

  it('is played at once though native code heard of it only after moving on', async () => {
    const phone = await setUp()
    const app = await launchAndPlay(phone)
    const { episode } = app.audio.loaded!
    await act(async () => app.player.skipToNext())
    await act(async () => app.audio.playTo(5, 3600))

    await act(async () => app.audio.hearOfEnd(episode, 3600))

    expect(phone.saved('One')).toMatchObject({ played: true })
    expect(miniPlayer()).toHaveTextContent('Two')
  })

  it('opens at the start if it was the last one loaded, and played again it stays played, as on the web', async () => {
    const before = await setUp()
    // Opened once already, so it has a copy of the library.
    ;(await launch(before)).unmount()
    before.native = new FakeNativeBridge()
    before.data.goOffline()
    const app = await launchAndPlay(before, [])
    // So the next launch knows of this place before it has taken what was stored after it.
    await setVisibility(before, 'hidden')
    setTime('10:00')
    act(() => app.audio.playToEnd())
    const phone = endApp(before, app)

    const next = await launch(phone)
    expect(await within(row('One')).findByText('Played')).toBeInTheDocument()
    await waitFor(() => expect(next.audio.loaded).toMatchObject({ status: 'paused', position: 0 }))
    phone.data.goOnline()
    act(() => phone.device.goOnline())
    await waitFor(() => expect(phone.saved('One')).toMatchObject({ played: true, positionSeconds: 3600 }))
    const writes = phone.data.stateWrites().length

    setTime('11:00')
    await next.user.click(within(miniPlayer()).getByRole('button', { name: 'Play' }))
    await act(async () => next.audio.playTo(60, 3600))
    await next.user.click(within(miniPlayer()).getByRole('button', { name: 'Pause' }))

    await waitFor(() => expect(phone.data.stateWrites().slice(writes)).toEqual([{ positionSeconds: 60 }]))
    expect(phone.saved('One')).toMatchObject({ played: true })
    expect(within(row('One')).getByText('Played')).toBeInTheDocument()
  })

  it.each([
    ['skipped back', (audio: FakeNativeAudio) => audio.useControl('skipBack')],
    ['moved with the scrubber', (audio: FakeNativeAudio) => audio.scrubTo(600)],
    [
      'played again',
      (audio: FakeNativeAudio) => {
        audio.useControl('play')
        audio.playTo(5)
      },
    ],
  ])('stays played though it was then %s on the lock screen, and the app ended', async (_, use) => {
    const before = await setUp()
    const app = await launchAndPlay(before, [])
    await setVisibility(before, 'hidden')
    setTime('10:00')
    act(() => app.audio.playToEnd())
    setTime('10:01')
    act(() => use(app.audio))
    const { position } = app.audio.loaded!
    expect(position).not.toBe(3600)
    const phone = endApp(before, app)

    const next = await launch(phone)

    await waitFor(() => expect(phone.native.changes.stored).toEqual([]))
    expect(phone.saved('One')).toMatchObject({ played: true, positionSeconds: position })
    expect(next.audio.loaded).toMatchObject({ status: 'paused', position: 0 })
  })

  it('stays unplayed if it was marked so later on another device, whatever is done here before that arrives', async () => {
    const before = await setUp()
    const app = await launchAndPlay(before, [])
    await setVisibility(before, 'hidden')
    setTime('10:00')
    act(() => app.audio.playToEnd())
    const phone = endApp(before, app)
    phone.data.goOffline()
    const next = await launch(phone)
    expect(await within(row('One')).findByText('Played')).toBeInTheDocument()
    phone.data.goOnline()
    await phone.saveElsewhere('10:30', 'One', { played: false, positionSeconds: 0 })
    setTime('11:00')
    await next.user.click(within(miniPlayer()).getByRole('button', { name: 'Play' }))
    await act(async () => next.audio.playTo(60, 3600))

    await next.user.click(within(miniPlayer()).getByRole('button', { name: 'Pause' }))

    await waitFor(() => expect(phone.native.changes.stored).toEqual([]))
    expect(phone.saved('One')).toMatchObject({ played: false, positionSeconds: 60 })
  })

  it('stays on the phone until the backend has answered, and taken again does no harm', async () => {
    const before = await setUp()
    const app = await launchAndPlay(before, ['Two'])
    before.data.goOffline()
    before.device.storage.full = true
    await act(async () => app.audio.playToEnd())
    const kinds = ['position', 'finished', 'taken']
    expect(before.native.changes.stored.map(({ kind }) => kind)).toEqual(kinds)
    const phone = endApp(before, app)
    phone.data.goOnline()
    phone.data.holdSaves()
    const next = await launch(phone)
    expect(phone.native.changes.stored.map(({ kind }) => kind)).toEqual(kinds)

    // The backend gets them, but the app ends before it hears so.
    const last = endApp(phone, next)
    await act(async () => phone.data.releaseSaves())
    await waitFor(() => expect(phone.saved('One')).toMatchObject({ played: true }))
    expect(last.native.changes.stored.map(({ kind }) => kind)).toEqual(kinds)
    await phone.saveElsewhere('10:30', 'One', { played: false })
    await phone.saveElsewhere('10:30', 'Two', { queueOrder: 1 })
    setTime('11:00')
    await launch(last)

    await waitFor(() => expect(last.native.changes.stored).toEqual([]))
    expect(phone.saved('One')).toMatchObject({ played: false })
    expect(phone.saved('Two')).toMatchObject({ queueOrder: 1 })
    await waitFor(() => expect(queued(last)).toEqual(['Two']))
  })
})

describe('an episode taken from the queue by an earlier run of the app', () => {
  it('is not in the first queue that native code is given, however old the app’s own is', async () => {
    const before = await setUp()
    const phone = endApp(before, await finishTwoLocked(before))
    phone.data.goOffline()
    phone.native.changes.refuseReading = true

    await launch(phone)
    expect(phone.native.audio.queuesGiven).toEqual([])
    phone.native.changes.refuseReading = false
    await setVisibility(phone, 'visible')

    await waitFor(() => expect(queued(phone)).toEqual(['Four']))
    for (const queue of phone.native.audio.queuesGiven) expect(queue.map(({ episode }) => episode.title)).toEqual(['Four'])
  })

  it('can be queued again before the backend has answered', async () => {
    const before = await setUp()
    const phone = endApp(before, await finishTwoLocked(before))
    phone.data.goOffline()
    const { user } = await launch(phone)
    await waitFor(() => expect(queued(phone)).toEqual(['Four']))

    await addToQueue(user, 'Two')

    await waitFor(() => expect(queued(phone)).toEqual(['Four', 'Two']))
    expect(phone.native.changes.stored).toContainEqual(expect.objectContaining({ kind: 'taken', episodeId: phone.idOf('Two') }))
  })
})

describe('what finished or was taken from the queue', () => {
  /** Opens the app with no network, after `finishTwoLocked`. The backend has none of that. */
  async function launchOffline() {
    const before = await setUp()
    const phone = endApp(before, await finishTwoLocked(before))
    phone.data.goOffline()
    const app = await launch(phone)
    const writes = phone.data.stateWrites().length
    expect(phone.native.changes.stored.map(({ kind }) => kind)).toEqual(expect.arrayContaining(['finished', 'taken']))
    return { phone, app, newWrites: () => phone.data.stateWrites().slice(writes) }
  }

  it('is forgotten on signing out', async () => {
    const { phone, app, newWrites } = await launchOffline()
    await openLibrary(app.user)

    await chooseLibraryAction(app.user, 'Sign out')
    await screen.findByRole('heading', { name: 'Sign in to TinCan' })
    phone.data.goOnline()
    await act(async () => phone.device.goOnline())

    expect(phone.native.changes.stored).toEqual([])
    expect(phone.native.audio.queue).toEqual([])
    expect(newWrites()).toEqual([])
  })

  it('is forgotten on unsubscribing from its podcast, and not for any other', async () => {
    const before = await setUp()
    const phone = endApp(before, await finishTwoLocked(before))
    const other = phone.data.seedPodcast('https://feeds.example.com/other.xml', { title: 'Another Show' })
    const [otherId] = phone.data.ingest(other, [episode('Elsewhere', 1)])
    phone.native.changes.store({ kind: 'finished', at: at('11:30'), episodeId: otherId, podcastId: other, position: 3600 })
    phone.data.holdSaves()
    const app = await launch(phone)

    await app.user.click(screen.getByRole('button', { name: 'Unsubscribe' }))
    await app.user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Unsubscribe' }))

    await waitFor(() => expect(phone.native.changes.stored).toMatchObject([{ episodeId: otherId }]))
    act(() => phone.data.releaseSaves())
    await waitFor(() => expect(phone.native.changes.stored).toEqual([]))
    expect(phone.data.savedState(otherId)).toMatchObject({ played: true })
  })
})
