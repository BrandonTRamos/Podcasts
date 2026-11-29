import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { App } from './App'
import type { EpisodeStateChange } from './services'
import { fakeAuth, type FakeDataApi, fakeDataApi, FakeDevice, fakeIphoneServices, FakeNativeBridge } from './test/fakes'
import { chooseAction, chooseLibraryAction, openLibrary, setIphoneVisibility } from './test/ui'

// The iPhone app's queue. Native code holds it, and moves on through it
// whether or not JavaScript is running: these are what it is told, and what
// the app does with what it reports.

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
  durationSeconds: 3600,
  enclosureUrl: 'http://media.example.com/show/ep2.mp3',
}
const third = {
  title: 'Episode 3: The Finale',
  publishedAt: '2026-11-12T08:00:00.000Z',
  durationSeconds: 7200,
  enclosureUrl: 'https://media.example.com/show/ep3.mp3',
}

type User = ReturnType<typeof userEvent.setup>
type Phone = { data: FakeDataApi; native: FakeNativeBridge; device: FakeDevice }

/** A backend holding one show with three episodes, with the owner signed in, and an iPhone. */
async function setUp() {
  const data = fakeDataApi()
  const podcastId = data.seedPodcast('https://feeds.example.com/show.xml', show)
  const [firstId, secondId, thirdId] = data.ingest(podcastId, [first, second, third])
  await fakeAuth(owner).signIn(owner.email, owner.password)
  return { data, podcastId, firstId, secondId, thirdId, native: new FakeNativeBridge(), device: new FakeDevice() }
}

/** Launches the app, or loads its page again. */
function open({ data, native, device }: Phone) {
  const services = fakeIphoneServices({ auth: fakeAuth(owner), data, native, device })
  const { unmount } = render(<App services={services} />)
  return { audio: native.audio, downloads: native.downloads, player: services.player, log: services.device.playbackLog, user: userEvent.setup(), unmount }
}

/** Launches the app, or loads its page again, and opens the show. */
async function launch(phone: Phone) {
  const app = open(phone)
  await openShow(app.user)
  return app
}

async function openShow(user: User) {
  await openLibrary(user)
  // The mini player names the show too.
  const podcasts = await screen.findByRole('list', { name: 'Podcasts' })
  await user.click(within(podcasts).getByRole('button', { name: /The Example Show/ }))
  await screen.findByRole('list', { name: 'Episodes' })
}

function row(title: string) {
  const list = screen.getByRole('list', { name: 'Episodes' })
  return within(list).getAllByRole('listitem').find((item) => within(item).queryByRole('heading', { name: title }))!
}

const addToQueue = (user: User, title: string) => chooseAction(user, row(title), 'Add to queue')
const playNext = (user: User, title: string) => chooseAction(user, row(title), 'Play next')

/** The titles that native code has queued, in order. */
const queued = ({ native }: Phone) => native.audio.queue.map(({ episode }) => episode.title)

/** A change saved on another device. */
const saveElsewhere = ({ data, podcastId }: { data: FakeDataApi; podcastId: string }, episodeId: string, change: EpisodeStateChange, at = Date.now()) =>
  act(async () => void (await data.anotherDevice().saveEpisodeState(episodeId, podcastId, change, new Date(at).toISOString())))

const at = (time: string) => Date.parse(`2026-11-29T${time}:00.000Z`)

afterEach(() => {
  Reflect.deleteProperty(document, 'visibilityState')
  vi.useRealTimers()
})

describe('the queue native code holds', () => {
  it('is the app’s, whenever an episode is added, moved or removed', async () => {
    const phone = await setUp()
    const { user } = await launch(phone)

    await addToQueue(user, first.title)
    await waitFor(() => expect(queued(phone)).toEqual([first.title]))
    await addToQueue(user, second.title)
    await waitFor(() => expect(queued(phone)).toEqual([first.title, second.title]))
    await playNext(user, third.title)
    await waitFor(() => expect(queued(phone)).toEqual([third.title, first.title, second.title]))

    await user.click(screen.getByRole('button', { name: 'Queue' }))
    const list = await screen.findByRole('list', { name: 'Queued episodes' })
    await user.click(within(within(list).getAllByRole('listitem')[0]).getByRole('button', { name: 'Remove' }))
    await waitFor(() => expect(queued(phone)).toEqual([first.title, second.title]))
  })

  it('has each episode’s saved position, artwork and titles, and an address that iOS allows', async () => {
    const phone = await setUp()
    await saveElsewhere(phone, phone.secondId, { positionSeconds: 1200 })
    const { user } = await launch(phone)
    await within(row(second.title)).findByText('40 min left')

    await addToQueue(user, second.title)

    await waitFor(() => expect(phone.native.audio.queue).toHaveLength(1))
    expect(phone.native.audio.queue[0]).toMatchObject({
      episode: {
        id: phone.secondId,
        title: second.title,
        podcastTitle: show.title,
        artworkUrl: show.artworkUrl,
        enclosureUrl: 'https://media.example.com/show/ep2.mp3',
      },
      position: 1200,
    })
  })

  it('follows what is changed on another device while the app is open', async () => {
    const phone = await setUp()
    const { user } = await launch(phone)
    await addToQueue(user, first.title)
    await addToQueue(user, second.title)

    await saveElsewhere(phone, phone.firstId, { queueOrder: null })

    await waitFor(() => expect(queued(phone)).toEqual([second.title]))
  })

  it('is given only once everything stored on the phone has been taken', async () => {
    const phone = await setUp()
    await saveElsewhere(phone, phone.firstId, { positionSeconds: 100, queueOrder: 1 }, Date.now() - 60_000)
    const { firstId: episodeId, podcastId } = phone
    phone.native.changes.store({ kind: 'position', at: Date.now(), episodeId, podcastId, position: 900 })
    phone.native.changes.refuseReading = true

    await launch(phone)
    expect(await within(row(first.title)).findByText('Queued')).toBeInTheDocument()
    expect(phone.native.audio.calls).not.toContain('setQueue')

    phone.native.changes.refuseReading = false
    await setIphoneVisibility(phone, 'visible')

    await waitFor(() => expect(phone.native.audio.queue).toMatchObject([{ episode: { id: episodeId }, position: 900 }]))
    expect(phone.native.audio.calls.filter((call) => call === 'setQueue')).toHaveLength(1)
  })

  it('is given again at the next chance if it could not be', async () => {
    const phone = await setUp()
    const { user } = await launch(phone)
    phone.native.audio.refuseNext('setQueue')
    await addToQueue(user, first.title)
    expect(queued(phone)).toEqual([])

    await setIphoneVisibility(phone, 'hidden')

    expect(queued(phone)).toEqual([first.title])
  })
})

/** Launches the app with the second and third episodes queued, and the first playing at 1:40. */
async function launchAndPlay(phone: Phone) {
  const app = await launch(phone)
  await addToQueue(app.user, second.title)
  await addToQueue(app.user, third.title)
  await app.user.click(within(screen.getByRole('list', { name: 'Episodes' })).getByRole('button', { name: first.title }))
  await act(async () => app.audio.playTo(100, 2700))
  return app
}

const miniPlayer = () => screen.getByRole('region', { name: 'Mini player' })

describe('when an episode ends', () => {
  it('native code starts the next from its saved position, without JavaScript, and the app shows it on return', async () => {
    const phone = await setUp()
    await saveElsewhere(phone, phone.thirdId, { positionSeconds: 1200 })
    const app = await launchAndPlay(phone)
    const calls = app.audio.calls.length
    await setIphoneVisibility(phone, 'hidden')

    act(() => {
      app.audio.playToEnd()
      app.audio.playTo(5, 3600)
      app.audio.playToEnd()
    })
    expect(app.audio.loaded).toMatchObject({ episode: { title: third.title }, status: 'waiting', position: 1200 })
    act(() => app.audio.playTo(1260, 7200))
    expect(app.audio.calls.slice(calls)).not.toContain('load')
    expect(miniPlayer()).toHaveTextContent(first.title)

    await setIphoneVisibility(phone, 'visible')

    expect(miniPlayer()).toHaveTextContent(third.title)
    expect(within(miniPlayer()).getByRole('button', { name: 'Pause' })).toBeInTheDocument()
    await app.user.click(within(miniPlayer()).getByRole('button', { name: new RegExp(third.title) }))
    expect(screen.getByRole('slider', { name: 'Seek' })).toHaveValue('1260')
    expect(app.audio.calls.slice(calls)).not.toContain('load')
  })

  it('marks each played and takes each from the queue, with the times that happened', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(at('09:00'))
    const phone = await setUp()
    const app = await launchAndPlay(phone)
    await setIphoneVisibility(phone, 'hidden')
    vi.setSystemTime(at('10:00'))
    act(() => {
      app.audio.playToEnd()
      app.audio.playTo(5, 3600)
    })
    vi.setSystemTime(at('11:00'))
    act(() => app.audio.playToEnd())
    // After one was done here, and before the other.
    await saveElsewhere(phone, phone.firstId, { played: false, positionSeconds: 0 }, at('10:30'))
    await saveElsewhere(phone, phone.secondId, { played: false, positionSeconds: 60 }, at('10:30'))
    vi.setSystemTime(at('12:00'))

    await setIphoneVisibility(phone, 'visible')

    await waitFor(() => expect(phone.native.changes.stored).toEqual([]))
    expect(phone.data.savedState(phone.firstId)).toMatchObject({ played: false, positionSeconds: 0 })
    expect(phone.data.savedState(phone.secondId)).toMatchObject({ played: true, positionSeconds: 3600, queueOrder: null })
    expect(phone.data.savedState(phone.thirdId)).toMatchObject({ played: false, queueOrder: null })
    expect(queued(phone)).toEqual([])
  })

  it('stops there with nothing queued', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(at('09:00'))
    const phone = await setUp()
    const app = await launchAndPlay(phone)
    await setIphoneVisibility(phone, 'hidden')
    act(() => {
      app.audio.playToEnd()
      app.audio.playTo(5, 3600)
      app.audio.playToEnd()
      app.audio.playTo(5, 7200)
      vi.setSystemTime(at('12:00'))
      app.audio.playToEnd()
    })

    await setIphoneVisibility(phone, 'visible')

    expect(miniPlayer()).toHaveTextContent(third.title)
    expect(within(miniPlayer()).getByRole('button', { name: 'Play' })).toBeInTheDocument()
    expect(phone.data.savedState(phone.thirdId)).toMatchObject({ played: true, positionSeconds: 7200 })
  })
})

describe('skipping to the next episode', () => {
  it('from the app is done by native code, and keeps the place in the one left', async () => {
    const phone = await setUp()
    const app = await launchAndPlay(phone)
    const calls = app.audio.calls.length

    // No screen has a button for it.
    await act(async () => app.player.skipToNext())

    expect(app.audio.calls.slice(calls)).toContain('next')
    expect(app.audio.calls.slice(calls)).not.toContain('load')
    expect(app.audio.loaded).toMatchObject({ episode: { title: second.title }, status: 'waiting', position: 0 })
    expect(miniPlayer()).toHaveTextContent(second.title)
    await waitFor(() => expect(phone.data.savedState(phone.firstId)).toMatchObject({ positionSeconds: 100, played: false }))
    expect(phone.data.savedState(phone.secondId)).toMatchObject({ queueOrder: null })
    expect(queued(phone)).toEqual([third.title])
  })

  it('from the app goes to the one just made next', async () => {
    const phone = await setUp()
    const app = await launchAndPlay(phone)
    await saveElsewhere(phone, phone.thirdId, { queueOrder: 0.5 })

    await act(async () => app.player.skipToNext())

    expect(app.audio.loaded).toMatchObject({ episode: { title: third.title } })
  })

  it('from the lock screen while JavaScript is stopped stores that place, and shows on return', async () => {
    const phone = await setUp()
    const app = await launchAndPlay(phone)
    await setIphoneVisibility(phone, 'hidden')
    act(() => {
      app.audio.playTo(900)
      app.audio.useControl('next')
    })
    expect(phone.native.changes.stored).toMatchObject([
      { kind: 'position', episodeId: phone.firstId, position: 900 },
      { kind: 'taken', episodeId: phone.secondId },
    ])

    await setIphoneVisibility(phone, 'visible')

    expect(miniPlayer()).toHaveTextContent(second.title)
    expect(phone.data.savedState(phone.firstId)).toMatchObject({ positionSeconds: 900, played: false })
    expect(phone.data.savedState(phone.secondId)).toMatchObject({ queueOrder: null })
  })
})

describe('an episode that native code has taken from the queue', () => {
  it('is not put back by a queue from before JavaScript knew', async () => {
    const phone = await setUp()
    const app = await launchAndPlay(phone)
    await setIphoneVisibility(phone, 'hidden')
    act(() => {
      app.audio.playToEnd()
      app.audio.playTo(5, 3600)
      app.audio.useControl('next')
    })

    // As JavaScript starts again, what it was told before it was stopped can come first.
    await saveElsewhere(phone, phone.firstId, { queueOrder: 9 })

    expect(queued(phone)).toEqual([first.title])
    await setIphoneVisibility(phone, 'visible')
    expect(queued(phone)).toEqual([first.title])
  })

  // The place must not be sent first: it was made later, so what was taken would lose to it and be queued again.
  it.each([
    ['the app comes back', (phone: Phone) => setIphoneVisibility(phone, 'visible')],
    // As it starts again, what JavaScript was told before it was stopped can come first.
    [
      'the queue changes elsewhere, before the page shows',
      (phone: Phone & { podcastId: string; firstId: string }) => saveElsewhere(phone, phone.firstId, { queueOrder: 9 }, at('10:30')),
    ],
  ])('stays out of the queue though its place moved after it was taken, once %s', async (_, startAgain) => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(at('09:00'))
    const phone = await setUp()
    const app = await launchAndPlay(phone)
    await setIphoneVisibility(phone, 'hidden')
    vi.setSystemTime(at('10:00'))
    act(() => app.audio.playToEnd())
    vi.setSystemTime(at('10:05'))
    act(() => app.audio.playTo(300, 3600))
    vi.setSystemTime(at('11:00'))

    await startAgain(phone)

    await waitFor(() => expect(phone.data.savedState(phone.secondId)).toMatchObject({ positionSeconds: 300, queueOrder: null }))
    await waitFor(() => expect(phone.native.changes.stored).toEqual([]))
    expect(phone.data.savedState(phone.secondId)).toMatchObject({ positionSeconds: 300, queueOrder: null })
    expect(queued(phone)).not.toContain(second.title)
  })

  it('is put back by being queued again', async () => {
    const phone = await setUp()
    const app = await launchAndPlay(phone)
    phone.data.holdSaves()
    await act(async () => app.player.skipToNext())
    expect(queued(phone)).toEqual([third.title])
    expect(phone.native.changes.stored).toContainEqual(expect.objectContaining({ kind: 'taken' }))

    await addToQueue(app.user, second.title)

    await waitFor(() => expect(queued(phone)).toEqual([third.title, second.title]))
  })

  it('leaves the app’s queue though a page that iOS loaded again hears of it before it knows what is queued', async () => {
    const phone = await setUp()
    const app = await launchAndPlay(phone)
    phone.native.endPage()
    app.unmount()
    act(() => app.audio.playToEnd())
    const { observeQueue, observeEpisodeStates } = phone.data
    const held: (() => void)[] = []
    phone.data.observeQueue = (observer) => {
      held.push(() => void observeQueue(observer))
      return () => {}
    }
    phone.data.observeEpisodeStates = (podcastId, observer) => {
      held.push(() => void observeEpisodeStates(podcastId, observer))
      return () => {}
    }

    // iOS has cleared web storage, with the app's copy of the queue.
    open({ ...phone, device: new FakeDevice() })
    await screen.findByRole('region', { name: 'Mini player' })
    await act(async () => {})
    await waitFor(() => expect(phone.data.savedState(phone.secondId)).toMatchObject({ queueOrder: null }))
    await act(async () => held.forEach((arrives) => arrives()))

    expect(miniPlayer()).toHaveTextContent(second.title)
    await waitFor(() => expect(queued(phone)).toEqual([third.title]))
    await waitFor(() => expect(phone.native.changes.stored).toEqual([]))
  })

  it('is heard of by the next page if the backend didn’t have it', async () => {
    const phone = await setUp()
    const app = await launchAndPlay(phone)
    phone.data.goOffline()
    phone.device.storage.full = true
    await act(async () => app.audio.playToEnd())
    phone.native.endPage()
    app.unmount()
    phone.data.goOnline()

    await launch(phone)

    await waitFor(() => expect(phone.data.savedState(phone.firstId)).toMatchObject({ played: true }))
    await waitFor(() => expect(phone.data.savedState(phone.secondId)).toMatchObject({ queueOrder: null }))
    await waitFor(() => expect(phone.native.changes.stored).toEqual([]))
    expect(queued(phone)).toEqual([third.title])
  })
})

describe('a page that iOS loads again beside the queue native code holds', () => {
  /** The first episode plays, with the second and third queued, as iOS ends the page. Web storage has lost the app's copy of the queue. */
  async function endPage() {
    const phone = await setUp()
    const app = await launchAndPlay(phone)
    await waitFor(() => expect(queued(phone)).toEqual([second.title, third.title]))
    phone.native.endPage()
    app.unmount()
    phone.device.storage.remove('copy:queue')
    return phone
  }

  it('leaves it alone, with no network, until the app knows what is queued', async () => {
    const phone = await endPage()
    phone.data.goOffline()
    const given = phone.native.audio.queuesGiven.length

    const app = await launch(phone)
    expect(miniPlayer()).toHaveTextContent(first.title)
    // Part of the queue is no better than none of it.
    await addToQueue(app.user, first.title)
    await setIphoneVisibility(phone, 'hidden')

    expect(phone.native.audio.queuesGiven.slice(given)).toEqual([])
    act(() => app.audio.playToEnd())
    expect(app.audio.loaded).toMatchObject({ episode: { title: second.title }, status: 'waiting' })

    phone.data.goOnline()
    await setIphoneVisibility(phone, 'visible')
    // Where it was added goes by what the app knew then.
    await waitFor(() => expect(queued(phone)).toEqual([first.title, third.title]))
  })

  it('empties it at once, if the app knows that nothing is queued', async () => {
    const phone = await endPage()
    await saveElsewhere(phone, phone.secondId, { queueOrder: null }, Date.now() + 1000)
    await saveElsewhere(phone, phone.thirdId, { queueOrder: null }, Date.now() + 1000)

    await launch(phone)

    await waitFor(() => expect(queued(phone)).toEqual([]))
  })

  it('adds to it once it has run out, though the rest isn’t known', async () => {
    const phone = await endPage()
    phone.data.goOffline()
    const app = await launch(phone)
    await addToQueue(app.user, first.title)
    expect(queued(phone)).toEqual([second.title, third.title])

    await act(async () => app.audio.playToEnd())
    await act(async () => app.audio.playTo(5, 3600))
    await act(async () => app.audio.playToEnd())

    await waitFor(() => expect(queued(phone)).toEqual([first.title]))
  })

  it('replaces it with what is added, if it has nothing left, though the rest isn’t known', async () => {
    const phone = await endPage()
    act(() => {
      phone.native.audio.playToEnd()
      phone.native.audio.playToEnd()
    })
    expect(queued(phone)).toEqual([])
    phone.data.goOffline()

    const app = await launch(phone)
    await addToQueue(app.user, first.title)

    await waitFor(() => expect(queued(phone)).toEqual([first.title]))
  })
})

describe('a command given before the app has heard that native code moved on', () => {
  /** The first episode has ended, or been skipped, and the second is loaded at 20:00. The app still shows the first. */
  async function moveOnUnheard(how: (app: Awaited<ReturnType<typeof launchAndPlay>>) => void) {
    const phone = await setUp()
    await saveElsewhere(phone, phone.secondId, { positionSeconds: 1200 })
    const app = await launchAndPlay(phone)
    await act(async () => app.audio.playTo(2690))
    app.audio.holdReports()
    act(() => how(app))
    expect(miniPlayer()).toHaveTextContent(first.title)
    const { secondId } = phone
    /** Lets everything arrive, and checks that the app shows the second as native code has it. */
    const expectSecond = async (status: 'playing' | 'paused') => {
      await waitFor(() => expect(miniPlayer()).toHaveTextContent(second.title))
      await act(async () => app.audio.releaseReports())
      expect(miniPlayer()).toHaveTextContent(second.title)
      expect(within(miniPlayer()).getByRole('button', { name: status === 'playing' ? 'Pause' : 'Play' })).toBeInTheDocument()
      expect(app.audio.loaded).toMatchObject({ episode: { id: secondId }, position: 1200 })
      expect(app.player.getState()).toMatchObject({ position: 1200 })
    }
    return { phone, app, expectSecond }
  }

  const atItsEnd = ({ audio }: { audio: FakeNativeBridge['audio'] }) => audio.playToEnd()

  it('to skip forward leaves the next episode where it was, and is never saved as its place', async () => {
    const { phone, app, expectSecond } = await moveOnUnheard(atItsEnd)

    await act(async () => app.player.skipForward())

    await expectSecond('playing')
    expect(app.audio.loaded).toMatchObject({ status: 'waiting' })
    await act(async () => app.audio.playTo(1210, 3600))
    await act(async () => app.player.pause())
    await waitFor(() => expect(phone.data.savedState(phone.secondId)).toMatchObject({ positionSeconds: 1210, played: false }))
    expect(phone.data.savedState(phone.firstId)).toMatchObject({ played: true })
    expect(queued(phone)).toEqual([third.title])
  })

  it('to seek does the same', async () => {
    const { app, expectSecond } = await moveOnUnheard(atItsEnd)

    await act(async () => app.player.seekTo(600))

    await expectSecond('playing')
  })

  it('to pause pauses the next episode where it starts, and shows that it has', async () => {
    const { app, expectSecond } = await moveOnUnheard(atItsEnd)

    await app.user.click(within(miniPlayer()).getByRole('button', { name: 'Pause' }))

    await expectSecond('paused')
    expect(app.audio.loaded).toMatchObject({ status: 'paused' })
  })

  it('to play never plays the next episode, nor gives it the stored copy of the one before', async () => {
    const phone = await setUp()
    const app = await launchAndPlay(phone)
    await chooseAction(app.user, row(first.title), 'Download')
    act(() => app.downloads.finish(first.title))
    await act(async () => app.player.pause())
    await setIphoneVisibility(phone, 'hidden')
    act(() => {
      app.audio.useControl('next')
      app.audio.useControl('pause')
    })

    // As the app comes back, with the answer to what is loaded still on its way.
    app.audio.holdReports()
    phone.native.changes.holdReads()
    await setIphoneVisibility(phone, 'visible')
    expect(miniPlayer()).toHaveTextContent(first.title)
    await app.user.click(within(miniPlayer()).getByRole('button', { name: 'Play' }))

    expect(app.audio.loaded).toMatchObject({ episode: { id: phone.secondId }, status: 'paused' })
    expect(app.audio.localCopy).toBeNull()
    expect(miniPlayer()).toHaveTextContent(second.title)
    expect(within(miniPlayer()).getByRole('button', { name: 'Play' })).toBeInTheDocument()
    await act(async () => {
      phone.native.changes.releaseReads()
      app.audio.releaseReports()
    })
    expect(miniPlayer()).toHaveTextContent(second.title)
    expect(within(miniPlayer()).queryByText('Loading')).not.toBeInTheDocument()
    await app.user.click(within(miniPlayer()).getByRole('button', { name: 'Play' }))
    expect(app.audio.loaded).toMatchObject({ episode: { id: phone.secondId }, status: 'waiting' })
  })

  it('to take up a place from another device leaves the next episode where it was', async () => {
    const phone = await setUp()
    await saveElsewhere(phone, phone.secondId, { positionSeconds: 1200 })
    const app = await launchAndPlay(phone)
    await act(async () => app.player.pause())
    app.audio.holdReports()
    act(() => {
      app.audio.useControl('next')
      app.audio.useControl('pause')
    })

    await saveElsewhere(phone, phone.firstId, { positionSeconds: 900 }, Date.now() + 1000)

    await waitFor(() => expect(app.audio.calls).toContain('adopt'))
    expect(app.audio.loaded).toMatchObject({ episode: { id: phone.secondId }, status: 'paused', position: 1200 })
    await waitFor(() => expect(miniPlayer()).toHaveTextContent(second.title))
    await act(async () => app.audio.releaseReports())
    expect(miniPlayer()).toHaveTextContent(second.title)
    expect(phone.data.savedState(phone.secondId)).toMatchObject({ positionSeconds: 1200 })
    // Once moved, the app would have had to move it back.
    expect(app.audio.calls.filter((call) => call === 'adopt')).toHaveLength(1)
  })

  it.each(['playing', 'paused'])('to play the next episode, which is already %s, carries on from where it is', async (status) => {
    const phone = await setUp()
    const app = await launchAndPlay(phone)
    await setIphoneVisibility(phone, 'hidden')
    act(() => {
      app.audio.playToEnd()
      if (status === 'playing') app.audio.playTo(1800, 3600)
      else app.audio.pauseByItself(1800)
    })
    app.audio.holdReports()
    phone.native.changes.holdReads()
    await setIphoneVisibility(phone, 'visible')

    await app.user.click(within(screen.getByRole('list', { name: 'Episodes' })).getByRole('button', { name: second.title }))

    expect(app.audio.loaded).toMatchObject({ episode: { id: phone.secondId }, status: 'waiting', position: 1800 })
    expect(miniPlayer()).toHaveTextContent(second.title)
    expect(app.player.getState()).toMatchObject({ position: 1800 })
    await act(async () => {
      phone.native.changes.releaseReads()
      app.audio.releaseReports()
    })
    expect(app.audio.loaded).toMatchObject({ position: 1800 })
    await act(async () => app.audio.playTo(1810, 3600))
    await act(async () => app.player.pause())
    await waitFor(() => expect(phone.data.savedState(phone.secondId)).toMatchObject({ positionSeconds: 1810, queueOrder: null }))
  })

  it('to go to the next one doesn’t pass over the one that has just started', async () => {
    const { phone, app, expectSecond } = await moveOnUnheard(atItsEnd)

    await act(async () => app.player.skipToNext())

    await expectSecond('playing')
    expect(app.audio.calls).toContain('next')
    expect(queued(phone)).toEqual([third.title])
  })

  it('to stop, as a download is deleted, leaves the next episode playing', async () => {
    const phone = await setUp()
    const app = await launchAndPlay(phone)
    await chooseAction(app.user, row(first.title), 'Download')
    act(() => app.downloads.finish(first.title))
    await app.user.click(screen.getByRole('button', { name: 'Downloads' }))
    app.audio.holdReports()
    act(() => app.audio.playToEnd())

    const downloads = await screen.findByRole('list', { name: 'Downloaded episodes' })
    await app.user.click(within(downloads).getByRole('button', { name: 'Delete download' }))

    expect(app.audio.loaded).toMatchObject({ episode: { id: phone.secondId }, status: 'waiting' })
    await waitFor(() => expect(miniPlayer()).toHaveTextContent(second.title))
    expect(within(miniPlayer()).getByRole('button', { name: 'Pause' })).toBeInTheDocument()
    expect(phone.native.downloads.of(first.title)).toBeUndefined()
  })
})

describe('where a queued episode starts', () => {
  it('is never put back to an older place by what was read before JavaScript was stopped', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(at('09:00'))
    const phone = await setUp()
    const app = await launchAndPlay(phone)
    await act(async () => app.player.pause())
    await act(async () => app.player.resume())
    await addToQueue(app.user, first.title)
    const startOfFirst = (queue = app.audio.queue) => queue.find(({ episode }) => episode.id === phone.firstId)?.position
    await waitFor(() => expect(startOfFirst()).toBe(100))

    phone.native.changes.holdReads()
    await playNext(app.user, third.title)
    await setIphoneVisibility(phone, 'hidden')
    vi.setSystemTime(at('10:00'))
    act(() => {
      app.audio.playTo(900)
      app.audio.useControl('next')
    })
    expect(startOfFirst()).toBe(900)
    vi.setSystemTime(at('11:00'))

    // JavaScript runs again with the page still hidden, and could be stopped again at any moment.
    const before = app.audio.queuesGiven.length
    await act(async () => phone.native.changes.releaseReads())

    const given = app.audio.queuesGiven.slice(before)
    expect(given).not.toEqual([])
    for (const queue of given) expect(startOfFirst(queue)).toBe(900)
  })
})

describe('signing out', () => {
  it('empties the queue, and forgets what native code did', async () => {
    const phone = await setUp()
    const app = await launchAndPlay(phone)
    phone.data.goOffline()
    await act(async () => app.audio.playToEnd())
    await openLibrary(app.user)

    await chooseLibraryAction(app.user, 'Sign out')
    await screen.findByRole('heading', { name: 'Sign in to TinCan' })
    await act(async () => {})

    expect(app.audio.loaded).toBeNull()
    expect(app.audio.queue).toEqual([])
    expect(phone.native.changes.stored).toEqual([])
  })
})
