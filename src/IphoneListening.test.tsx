import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { App } from './App'
import {
  fakeAuth,
  type FakeDataApi,
  fakeDataApi,
  FakeDevice,
  fakeIphoneServices,
  FakeNativeBridge,
} from './test/fakes'
import { chooseLibraryAction, openLibrary } from './test/ui'

// The listening changes that the iPhone's native code stores on the phone, so
// that they outlast JavaScript being stopped and the app being ended. The app
// runs over a fake of that native code. Times are on one day, and held still.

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
  enclosureUrl: 'https://media.example.com/show/ep2.mp3',
}

const at = (time: string) => Date.parse(`2026-11-14T${time}:00.000Z`)
const setTime = (time: string) => vi.setSystemTime(at(time))

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  setTime('09:00')
})

afterEach(() => {
  Reflect.deleteProperty(document, 'visibilityState')
  vi.useRealTimers()
})

/** A backend holding one show with two episodes, with the owner signed in, and an iPhone that has had the app open. */
async function setUp() {
  const data = fakeDataApi()
  const podcastId = data.seedPodcast('https://feeds.example.com/show.xml', show)
  const [firstId, secondId] = data.ingest(podcastId, [first, second])
  await fakeAuth(owner).signIn(owner.email, owner.password)
  const device = new FakeDevice()
  ;(await launch({ data, device, native: new FakeNativeBridge() })).unmount()
  return {
    data,
    device,
    native: new FakeNativeBridge(),
    podcastId,
    firstId,
    secondId,
    /** A position saved on another device at this time. */
    saveElsewhere: (time: string, positionSeconds: number) =>
      act(async () => {
        await data.anotherDevice().saveEpisodeState(firstId, podcastId, { positionSeconds }, new Date(at(time)).toISOString())
      }),
  }
}

type Phone = { data: FakeDataApi; device: FakeDevice; native: FakeNativeBridge }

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
  await user.click(
    within(await screen.findByRole('list', { name: 'Podcasts' })).getByRole('button', { name: /The Example Show/ }),
  )
  await screen.findByRole('list', { name: 'Episodes' })
}

type User = ReturnType<typeof userEvent.setup>

function row(title: string) {
  const list = screen.getByRole('list', { name: 'Episodes' })
  return within(list).getAllByRole('listitem').find((item) => within(item).queryByRole('heading', { name: title }))!
}

/** Launches the app, taps the first episode, and plays to 1:40. */
async function launchAndPlay(phone: Phone) {
  const app = await launch(phone)
  await app.user.click(within(row(first.title)).getByRole('button', { name: first.title }))
  await act(async () => app.audio.playTo(100, 2700))
  return app
}

/** The app goes to the background, where JavaScript is stopped, or comes back. */
function setVisibility({ native }: Phone, state: 'hidden' | 'visible') {
  // Native code is told first, as it is on the phone.
  native.audio.background(state === 'hidden')
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: state })
  return act(async () => void document.dispatchEvent(new Event('visibilitychange')))
}

/** The app ends, in whatever way, and is opened again. */
async function relaunch<T extends Phone>(phone: T, app: { unmount: () => void }, meanwhile = () => {}) {
  const native = phone.native.endApp()
  app.unmount()
  Reflect.deleteProperty(document, 'visibilityState')
  meanwhile()
  return { ...(await launch({ ...phone, native })), native }
}

describe('a change that native code stored while JavaScript was stopped', () => {
  /** A place at 15:00 in the first episode, stored at 10:00. It is now 11:00. */
  function storePlace({ native, firstId, podcastId }: Awaited<ReturnType<typeof setUp>>) {
    native.changes.store({ kind: 'position', at: at('10:00'), episodeId: firstId, podcastId, position: 900 })
    setTime('11:00')
  }

  it('is saved at launch, with the time it was made', async () => {
    const phone = await setUp()
    await phone.saveElsewhere('09:30', 100)
    storePlace(phone)

    await launch(phone)
    await waitFor(() => expect(phone.data.savedState(phone.firstId)).toMatchObject({ positionSeconds: 900 }))
    // Made after it, though before it was sent.
    await phone.saveElsewhere('10:30', 1200)

    expect(phone.data.savedState(phone.firstId)).toMatchObject({ positionSeconds: 1200 })
  })

  it('loses to one made later on another device', async () => {
    const phone = await setUp()
    await phone.saveElsewhere('10:30', 1200)
    storePlace(phone)

    await launch(phone)

    await waitFor(() => expect(phone.data.stateWrites()).toContainEqual({ positionSeconds: 900 }))
    expect(phone.data.savedState(phone.firstId)).toMatchObject({ positionSeconds: 1200 })
    expect(await within(row(first.title)).findByText('25 min left')).toBeInTheDocument()
  })

  it('waits for the network, and is then saved and removed from the phone', async () => {
    const phone = await setUp()
    storePlace(phone)
    phone.data.goOffline()
    await launch(phone)
    expect(await within(row(first.title)).findByText('30 min left')).toBeInTheDocument()

    phone.data.goOnline()
    act(() => phone.device.goOnline())

    await waitFor(() => expect(phone.data.savedState(phone.firstId)).toMatchObject({ positionSeconds: 900 }))
    await waitFor(() => expect(phone.native.changes.stored).toEqual([]))
  })

  it('stays on the phone until the backend has it, as web storage can fail or be written late', async () => {
    const phone = await setUp()
    storePlace(phone)
    phone.data.goOffline()
    phone.device.storage.full = true
    const app = await launch(phone)
    expect(await within(row(first.title)).findByText('30 min left')).toBeInTheDocument()

    const next = await relaunch(phone, app, () => phone.data.goOnline())

    await waitFor(() => expect(phone.data.savedState(phone.firstId)).toMatchObject({ positionSeconds: 900 }))
    await waitFor(() => expect(next.native.changes.stored).toEqual([]))
  })
})

describe('a stored change', () => {
  it('taken again, by a page loaded before it was removed, does no harm', async () => {
    const phone = await setUp()
    const app = await launchAndPlay(phone)
    phone.data.holdSaves()
    await act(async () => app.player.pause())
    phone.native.endPage()
    app.unmount()

    const next = await launch(phone)
    act(() => phone.data.releaseSaves())

    await waitFor(() => expect(phone.native.changes.stored).toEqual([]))
    expect(phone.data.savedState(phone.firstId)).toMatchObject({ positionSeconds: 100 })
    expect(next.audio.loaded).toMatchObject({ status: 'paused', position: 100 })
  })

  it('is removed at a later try if the first one fails', async () => {
    const phone = await setUp()
    const app = await launchAndPlay(phone)
    phone.native.changes.refuseRemoving = true
    await act(async () => app.player.pause())
    await waitFor(() => expect(phone.data.savedState(phone.firstId)).toMatchObject({ positionSeconds: 100 }))
    expect(phone.native.changes.stored).toHaveLength(1)
    const writes = phone.data.stateWrites().length

    phone.native.changes.refuseRemoving = false
    await setVisibility(phone, 'hidden')

    await waitFor(() => expect(phone.native.changes.stored).toEqual([]))
    expect(phone.data.stateWrites()).toHaveLength(writes)
  })

  it('of a kind that this version doesn’t know stays on the phone', async () => {
    const phone = await setUp()
    const unknown = { kind: 'from a later version', at: at('08:00'), episodeId: phone.firstId, podcastId: phone.podcastId }
    phone.native.changes.store(unknown as never)
    phone.native.changes.store({ kind: 'position', at: at('08:30'), episodeId: phone.secondId, podcastId: phone.podcastId, position: 60 })

    await launch(phone)

    await waitFor(() => expect(phone.data.savedState(phone.secondId)).toMatchObject({ positionSeconds: 60 }))
    await waitFor(() => expect(phone.native.changes.stored).toEqual([expect.objectContaining(unknown)]))
    expect(phone.data.savedState(phone.firstId)).toBeUndefined()
  })

  it('that could not be stored is in the playback log', async () => {
    const phone = await setUp()
    phone.native.changes.problem = 'NSCocoaErrorDomain 640'

    await launch(phone)

    expect(phone.device.playbackLog.lines().join('\n')).toContain('stored changes: NSCocoaErrorDomain 640')
  })

  it('is forgotten on signing out, wherever native audio had got to', async () => {
    const phone = await setUp()
    const app = await launchAndPlay(phone)
    act(() => app.audio.playTo(160))
    await openLibrary(app.user)

    await chooseLibraryAction(app.user, 'Sign out')
    await screen.findByRole('heading', { name: 'Sign in to TinCan' })
    await act(async () => {})

    expect(app.audio.loaded).toBeNull()
    expect(phone.native.changes.stored).toEqual([])
    expect(phone.data.stateWrites()).toEqual([])
    expect(phone.device.storage.keys()).not.toContain('unsynced')
  })

  it('to a podcast unsubscribed from is forgotten, and others are kept', async () => {
    const phone = await setUp()
    const { unsubscribe } = phone.data
    let finish = () => {}
    phone.data.unsubscribe = async (podcastId) => {
      await new Promise<void>((resolve) => (finish = resolve))
      await unsubscribe(podcastId)
    }
    const app = await launchAndPlay(phone)
    act(() => app.audio.playTo(160))
    const other = { kind: 'position', at: at('08:00'), episodeId: 'other episode', podcastId: 'other podcast', position: 60 } as const
    phone.native.changes.store(other)

    await app.user.click(screen.getByRole('button', { name: 'Unsubscribe' }))
    await app.user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Unsubscribe' }))

    // Sent while the backend removes the podcast, it could be left behind there.
    await waitFor(() => expect(phone.data.savedState('other episode')).toMatchObject({ positionSeconds: 60 }))
    await act(async () => finish())
    await waitFor(() => expect(phone.native.changes.stored).toEqual([]))
    expect(phone.data.savedState(phone.firstId)).toBeUndefined()
    expect(phone.data.stateWrites()).toEqual([{ positionSeconds: 60 }])
  })
})

describe('the place, while JavaScript is stopped', () => {
  /** Plays at 09:00, then on in the background to 15:00 in, at 10:00. It is now 11:00. */
  async function playInBackground(phone: Phone) {
    const app = await launchAndPlay(phone)
    await setVisibility(phone, 'hidden')
    setTime('10:00')
    act(() => app.audio.playTo(900))
    setTime('11:00')
    return app
  }

  it('is where the episode opens, and is saved, once the app has ended', async () => {
    const phone = await setUp()
    const app = await playInBackground(phone)
    expect(phone.data.savedState(phone.firstId)).toMatchObject({ positionSeconds: 100 })

    const next = await relaunch(phone, app)

    await waitFor(() => expect(next.audio.loaded).toMatchObject({ status: 'paused', position: 900 }))
    expect(next.audio.calls).not.toContain('adopt')
    expect(phone.data.savedState(phone.firstId)).toMatchObject({ positionSeconds: 900 })
  })

  it('is where the episode opens with no network too', async () => {
    const phone = await setUp()
    const app = await playInBackground(phone)

    const next = await relaunch(phone, app, () => phone.data.goOffline())

    await waitFor(() => expect(next.audio.loaded).toMatchObject({ status: 'paused', position: 900 }))
  })

  it('is not undone by what JavaScript last knew of it, as it starts again', async () => {
    const phone = await setUp()
    const app = await playInBackground(phone)
    // Before native code has said where it is.
    act(() => app.player.setSpeed(1.5))

    const next = await relaunch(phone, app)

    await waitFor(() => expect(next.audio.loaded).toMatchObject({ status: 'paused', position: 900 }))
    expect(phone.data.savedState(phone.firstId)).toMatchObject({ positionSeconds: 900 })
  })

  it('is saved on return with the time it got there, so a later change elsewhere wins', async () => {
    const phone = await setUp()
    const app = await launchAndPlay(phone)
    await setVisibility(phone, 'hidden')
    setTime('10:00')
    act(() => app.audio.pauseByItself(900))
    await phone.saveElsewhere('10:30', 1200)
    setTime('11:00')

    await setVisibility(phone, 'visible')

    await waitFor(() => expect(app.audio.loaded).toMatchObject({ status: 'paused', position: 1200 }))
    expect(phone.data.savedState(phone.firstId)).toMatchObject({ positionSeconds: 1200 })
    expect(phone.native.changes.stored).toEqual([])
  })

  // JavaScript can be given what it had asked for before or after it is told that the page shows again.
  it.each(['before', 'after'])('is not given up for an older one from elsewhere, if what was read before JavaScript was stopped comes %s the page shows', async (when) => {
    const phone = await setUp()
    const app = await launchAndPlay(phone)
    await act(async () => app.player.pause())
    phone.native.changes.holdReads()
    await setVisibility(phone, 'hidden')
    await phone.saveElsewhere('09:30', 1200)
    setTime('10:00')
    act(() => {
      app.audio.useControl('play')
      app.audio.pauseByItself(900)
    })
    setTime('11:00')

    if (when === 'before') await act(async () => phone.native.changes.releaseReads())
    expect(app.audio.loaded).toMatchObject({ position: 900 })
    await setVisibility(phone, 'visible')
    await act(async () => phone.native.changes.releaseReads())

    await waitFor(() => expect(phone.data.savedState(phone.firstId)).toMatchObject({ positionSeconds: 900 }))
    expect(app.audio.loaded).toMatchObject({ status: 'paused', position: 900 })
  })

  it('is saved on return with that time when the episode ended, so one marked unplayed elsewhere since stays so', async () => {
    const phone = await setUp()
    const app = await launchAndPlay(phone)
    await setVisibility(phone, 'hidden')
    setTime('10:00')
    act(() => app.audio.playToEnd())
    await act(async () => {
      const change = { played: false, positionSeconds: 0 }
      await phone.data.anotherDevice().saveEpisodeState(phone.firstId, phone.podcastId, change, new Date(at('10:30')).toISOString())
    })
    setTime('11:00')

    await setVisibility(phone, 'visible')

    await waitFor(() => expect(phone.data.stateWrites()).toContainEqual({ positionSeconds: 2700, played: true }))
    expect(phone.data.savedState(phone.firstId)).toMatchObject({ played: false, positionSeconds: 0 })
  })
})

describe('an episode opened somewhere other than its saved place', () => {
  it('stays there when paused at once', async () => {
    const phone = await setUp()
    await phone.saveElsewhere('08:00', 100)
    const app = await launch(phone)
    await within(row(first.title)).findByText('43 min left')
    const episode = { ...first, id: phone.firstId, podcastId: phone.podcastId, podcastTitle: null, artworkUrl: null }

    // As a chapter in its show notes does.
    await act(async () => app.player.play(episode, 500))
    await act(async () => app.player.pause())
    await act(async () => {})

    expect(app.audio.loaded).toMatchObject({ status: 'paused', position: 500 })
  })
})
