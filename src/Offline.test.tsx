import { act, render, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { App } from './App'
import { fakeAuth, type FakeDataApi, fakeDataApi, FakeDevice, fakeIphoneServices, FakeNativeBridge } from './test/fakes'
import { download, playback, playTo } from './test/nativePlayback'
import { chooseAction, openLibrary, plays, saveOn, setIphoneVisibility } from './test/ui'
import { owner, first, show, second, third } from './test/shows'

const feedUrl = 'https://feeds.example.com/show.xml'

/** A backend holding one show with three episodes, the first of which can be downloaded, with the owner signed in. */
async function backendWithShow() {
  const data = fakeDataApi()
  const podcastId = data.seedPodcast(feedUrl, show)
  const [firstId, secondId, thirdId] = data.ingest(podcastId, [first, second, third])
  await fakeAuth(owner).signIn(owner.email, owner.password)
  return { data, podcastId, firstId, secondId, thirdId }
}

type Data = FakeDataApi | ReturnType<FakeDataApi['anotherDevice']>

/**
 * Launches TinCan on an iPhone, as opening it from the home screen does, over
 * native code as the last launch left it, if given. Each launch gets its own
 * part of the page, so two devices can be open at once.
 */
function launchIphone(data: Data, device: FakeDevice, native = new FakeNativeBridge()) {
  const auth = fakeAuth(owner, { device })
  const container = document.body.appendChild(document.createElement('div'))
  const { unmount } = render(<App services={fakeIphoneServices({ auth, data, native, device })} />, { container })
  return {
    native,
    auth,
    unmount,
    /** Closes the app, and launches it again with what native code keeps on the phone. */
    relaunch() {
      const next = native.endApp()
      unmount()
      return launchIphone(data, device, next)
    },
    ...onScreen(container),
  }
}

/** What there is to see and do in the app open in `container`. */
function onScreen(container: HTMLElement) {
  const ui = within(container)
  const user = userEvent.setup()
  const app = {
    ui,
    user,
    async openShow() {
      await openLibrary(user, ui)
      await user.click(within(await ui.findByRole('list', { name: 'Podcasts' })).getByRole('button', { name: /The Example Show/ }))
      await ui.findByRole('list', { name: 'Episodes' })
    },
    /** The episode's entry in the show's list. */
    row(title: string) {
      const items = within(ui.getByRole('list', { name: 'Episodes' })).getAllByRole('listitem')
      const item = items.find((li) => within(li).queryByRole('heading', { name: title }))
      if (!item) throw new Error(`No episode "${title}" in the list`)
      return item
    },
    /** The button that plays the episode: its title, in the show's list. */
    playButton(title: string) {
      return within(app.row(title)).getByRole('button', { name: plays(title) })
    },
    async tap(title: string) {
      await user.click(app.playButton(title))
    },
    miniPlayer: () => ui.getByRole('region', { name: 'Mini player' }),
    offlineNotice: () => ui.queryByText(/You’re offline/),
  }
  return app
}

/** Uses TinCan online on an iPhone, as before a flight: opens the show, so this device keeps a copy of it, and native code downloads the first episode. */
async function prepareIphoneForFlight(data: Data, device: FakeDevice) {
  const app = launchIphone(data, device)
  await app.openShow()
  await download(app, first.title, app.row(first.title))
  await within(app.row(first.title)).findByText('Downloaded')
  return app
}

/** The device loses its network, as in airplane mode, and the backend can't be reached from it. */
function goOffline(data: Data, device: FakeDevice) {
  act(() => {
    if ('goOffline' in data) data.goOffline()
    else data.disconnect()
    device.goOffline()
  })
}

function goOnline(data: Data, device: FakeDevice) {
  act(() => {
    if ('goOnline' in data) data.goOnline()
    else data.reconnect()
    device.goOnline()
  })
}

afterEach(() => {
  Reflect.deleteProperty(document, 'visibilityState')
  vi.useRealTimers()
})

describe('opening TinCan with no network', () => {
  it('shows the library, its episodes and what has been played, as last seen', async () => {
    const { data, podcastId, secondId, thirdId } = await backendWithShow()
    data.seedEpisodeState({ episodeId: secondId, podcastId, positionSeconds: 0, played: true })
    data.seedEpisodeState({ episodeId: thirdId, podcastId, positionSeconds: 1800, played: false, queueOrder: 1 })
    const device = new FakeDevice()
    const before = await prepareIphoneForFlight(data, device)

    goOffline(data, device)
    const app = before.relaunch()

    expect(await app.ui.findByRole('heading', { name: 'Latest episodes' })).toBeInTheDocument()
    await app.openShow()
    expect(within(app.row(second.title)).getByText('Played')).toBeInTheDocument()
    expect(within(app.row(third.title)).getByText('1 hr 30 min left')).toBeInTheDocument()
    expect(within(app.row(third.title)).getByText('Queued')).toBeInTheDocument()
    expect(within(app.row(first.title)).getByText('Downloaded')).toBeInTheDocument()
    expect(app.ui.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('shows that it is offline, and when it is back online', async () => {
    const { data } = await backendWithShow()
    const device = new FakeDevice()
    const app = launchIphone(data, device)
    await openLibrary(app.user, app.ui)
    await app.ui.findByRole('button', { name: /The Example Show/ })
    expect(app.offlineNotice()).not.toBeInTheDocument()

    goOffline(data, device)

    // Awaited: the app may start watching the network just after it first shows.
    expect(await app.ui.findByText(/You’re offline/)).toBeInTheDocument()
    expect(app.ui.queryByRole('alert')).not.toBeInTheDocument()
    expect(app.ui.getByRole('button', { name: /The Example Show/ })).toBeInTheDocument()

    goOnline(data, device)

    await waitFor(() => expect(app.offlineNotice()).not.toBeInTheDocument())
  })

  it('renews an expired session once back online, with nothing to sign in to', async () => {
    const { data, firstId } = await backendWithShow()
    const device = new FakeDevice()
    const before = await prepareIphoneForFlight(data, device)
    const closed = before.native.endApp()
    before.unmount()
    before.auth.expireSession()
    goOffline(data, device)
    const app = launchIphone(data, device, closed)
    await app.openShow()
    await chooseAction(app.user, app.row(first.title), 'Mark played')

    goOnline(data, device)

    await waitFor(() => expect(data.savedState(firstId)).toMatchObject({ played: true }))
    expect(app.ui.queryByText(/sign in/i)).not.toBeInTheDocument()
  })

  it('asks to sign in again once back online if the session can’t be renewed, and syncs once signed in', async () => {
    const { data, firstId } = await backendWithShow()
    const device = new FakeDevice()
    const before = await prepareIphoneForFlight(data, device)
    const closed = before.native.endApp()
    before.unmount()
    before.auth.expireSession({ renewable: false })
    goOffline(data, device)
    const app = launchIphone(data, device, closed)
    await app.openShow()
    await chooseAction(app.user, app.row(first.title), 'Mark played')

    goOnline(data, device)

    const notice = await app.ui.findByRole('status', { name: 'Session expired' })
    expect(data.stateWrites()).toEqual([])
    expect(notice).toHaveTextContent('Sign in again to sync what you play on this device.')
    // Still in the app, with the change kept, until the listener chooses to sign in.
    expect(within(app.row(first.title)).getByText('Played')).toBeInTheDocument()
    await app.user.click(within(notice).getByRole('button', { name: 'Sign in' }))
    await app.user.type(app.ui.getByLabelText('Email'), owner.email)
    await app.user.type(app.ui.getByLabelText('Password'), owner.password)
    await app.user.click(app.ui.getByRole('button', { name: 'Sign in' }))

    expect(await app.ui.findByRole('heading', { name: 'Latest episodes' })).toBeInTheDocument()
    await waitFor(() => expect(data.savedState(firstId)).toMatchObject({ played: true }))
  })

  it('has the episode that was playing ready after signing in again, and saves its place once it plays on and the app goes to the background', async () => {
    const { data, firstId } = await backendWithShow()
    const device = new FakeDevice()
    const before = await prepareIphoneForFlight(data, device)
    const closed = before.native.endApp()
    before.unmount()
    before.auth.expireSession({ renewable: false })
    goOffline(data, device)
    const app = launchIphone(data, device, closed)
    await app.openShow()
    await app.tap(first.title)
    await playTo(app.native, 100, 2700)
    goOnline(data, device)
    const notice = await app.ui.findByRole('status', { name: 'Session expired' })
    await app.user.click(within(notice).getByRole('button', { name: 'Sign in' }))
    expect(playback(app.native).playing).toBe(false)

    await app.user.type(app.ui.getByLabelText('Email'), owner.email)
    await app.user.type(app.ui.getByLabelText('Password'), owner.password)
    await app.user.click(app.ui.getByRole('button', { name: 'Sign in' }))
    const miniPlayer = await app.ui.findByRole('region', { name: 'Mini player' })
    expect(miniPlayer).toHaveTextContent(first.title)
    await app.user.click(within(miniPlayer).getByRole('button', { name: 'Play' }))
    await playTo(app.native, 101, 2700)
    // The iPhone app sends the place on going to the background, and once a minute, not at once (accepted by the owner, 2026-12-07).
    await setIphoneVisibility(app, 'hidden')

    await waitFor(() => expect(data.savedState(firstId)).toMatchObject({ positionSeconds: 101 }))
  })
})

describe('playing with no network', () => {
  it('shows episodes that are not downloaded as unavailable', async () => {
    const { data } = await backendWithShow()
    const device = new FakeDevice()
    const app = await prepareIphoneForFlight(data, device)

    goOffline(data, device)

    expect(await within(app.row(second.title)).findByText('Not available offline')).toBeInTheDocument()
    expect(app.playButton(second.title)).toBeDisabled()
    expect(app.playButton(first.title)).toBeEnabled()
    expect(within(app.row(first.title)).queryByText('Not available offline')).not.toBeInTheDocument()

    goOnline(data, device)

    await waitFor(() => expect(app.playButton(second.title)).toBeEnabled())
    expect(within(app.row(second.title)).queryByText('Not available offline')).not.toBeInTheDocument()
  })
})

describe('syncing what was played offline', () => {
  it('keeps position, played state and queue changes made offline, through a relaunch, and syncs them when back online', async () => {
    const { data, firstId, secondId, thirdId } = await backendWithShow()
    const device = new FakeDevice()
    const app = await prepareIphoneForFlight(data, device)
    goOffline(data, device)

    await app.tap(first.title)
    await playTo(app.native, 600)
    await app.user.click(within(app.miniPlayer()).getByRole('button', { name: 'Pause' }))
    await chooseAction(app.user, app.row(second.title), 'Mark played')
    await chooseAction(app.user, app.row(third.title), 'Add to queue')
    await act(async () => {})
    expect(data.savedState(firstId)).toBeUndefined()

    const relaunched = app.relaunch()
    await relaunched.openShow()
    expect(within(relaunched.row(first.title)).getByText('35 min left')).toBeInTheDocument()
    expect(within(relaunched.row(second.title)).getByText('Played')).toBeInTheDocument()
    expect(within(relaunched.row(third.title)).getByText('Queued')).toBeInTheDocument()

    goOnline(data, device)

    await waitFor(() => {
      expect(data.savedState(firstId)).toMatchObject({ positionSeconds: 600, played: false })
      expect(data.savedState(secondId)).toMatchObject({ played: true })
      expect(data.savedState(thirdId)?.queueOrder).not.toBeNull()
    })
    expect(within(relaunched.row(third.title)).getByText('Queued')).toBeInTheDocument()
  })

  it('keeps every change made offline to one episode, however the network orders their saves', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    const at = (time: string) => vi.setSystemTime(new Date(`2026-11-14T${time}:00.000Z`))
    const { data, firstId } = await backendWithShow()
    const device = new FakeDevice()
    const app = await prepareIphoneForFlight(data, device)
    goOffline(data, device)
    at('10:00')
    await chooseAction(app.user, app.row(first.title), 'Mark played')
    at('10:05')
    await app.tap(first.title)
    await playTo(app.native, 600)
    await app.user.click(within(app.miniPlayer()).getByRole('button', { name: 'Pause' }))
    data.holdSaves()

    goOnline(data, device)
    await act(async () => {})
    // The later change, if sent alongside, would land first, and the earlier one then lose to it.
    act(() => data.releaseSaves({ newestFirst: true }))

    await waitFor(() => expect(data.savedState(firstId)).toMatchObject({ played: true, positionSeconds: 600 }))
    await act(async () => {})
    expect(within(app.row(first.title)).getByText('Played')).toBeInTheDocument()
  })

  describe('when one reported late, at launch, was made before another still waiting', () => {
    const at = (time: string) => vi.setSystemTime(new Date(`2026-11-14T${time}:00.000Z`))

    /**
     * Closes the app. Native code is found at its next launch to have stored
     * that the first episode got to 5:00 at 10:00, which this launch never took,
     * as when iOS stopped JavaScript meanwhile.
     */
    async function relaunchWithEarlierPlace(
      app: ReturnType<typeof launchIphone>,
      { data, device, podcastId, firstId }: { data: FakeDataApi; device: FakeDevice; podcastId: string; firstId: string },
    ) {
      const native = app.native.endApp()
      app.unmount()
      native.changes.store({ owner: 'fake-' + owner.email, kind: 'position', episodeId: firstId, podcastId, position: 300, at: Date.parse('2026-11-14T10:00:00.000Z') })
      at('10:10')
      const relaunched = launchIphone(data, device, native)
      await relaunched.openShow()
      return relaunched
    }

    // Native code makes every place, and gives the later one again at each launch until it is saved, so the later
    // change here is one the app makes itself: marking the episode unplayed sets its place back to the start.
    it('keeps the later one, if both changed the same thing', async () => {
      vi.useFakeTimers({ toFake: ['Date'] })
      const backend = await backendWithShow()
      const { data, podcastId, firstId } = backend
      data.seedEpisodeState({ episodeId: firstId, podcastId, positionSeconds: 0, played: true })
      const device = new FakeDevice()
      const app = await prepareIphoneForFlight(data, device)
      goOffline(data, device)
      at('10:05')
      await chooseAction(app.user, app.row(first.title), 'Mark unplayed')

      const relaunched = await relaunchWithEarlierPlace(app, { ...backend, device })
      expect(within(relaunched.row(first.title)).queryByText('40 min left')).not.toBeInTheDocument()
      expect(within(relaunched.row(first.title)).queryByText('Played')).not.toBeInTheDocument()
      goOnline(data, device)

      await waitFor(() => expect(data.savedState(firstId)).toMatchObject({ positionSeconds: 0, played: false }))
    })

    it('keeps both, if they changed different things', async () => {
      vi.useFakeTimers({ toFake: ['Date'] })
      const backend = await backendWithShow()
      const { data, firstId } = backend
      const device = new FakeDevice()
      const app = await prepareIphoneForFlight(data, device)
      goOffline(data, device)
      at('10:05')
      await chooseAction(app.user, app.row(first.title), 'Mark played')

      await relaunchWithEarlierPlace(app, { ...backend, device })
      goOnline(data, device)

      await waitFor(() => expect(data.savedState(firstId)).toMatchObject({ positionSeconds: 300, played: true }))
    })
  })

  it('shows changes made on other devices meanwhile once back online', async () => {
    const { data, podcastId, secondId } = await backendWithShow()
    const device = new FakeDevice()
    const app = await prepareIphoneForFlight(data, device)
    goOffline(data, device)
    // Made while this device was offline: its live update never reached it.
    data.seedEpisodeState({ episodeId: secondId, podcastId, positionSeconds: 0, played: true })

    goOnline(data, device)

    expect(await within(app.row(second.title)).findByText('Played')).toBeInTheDocument()
  })
})

describe('a network that seems up but reaches nothing', () => {
  it('catches up on returning to the foreground, though the browser thought it online throughout', async () => {
    const { data } = await backendWithShow()
    const device = new FakeDevice()
    const app = launchIphone(data, device)
    await openLibrary(app.user, app.ui)
    await app.ui.findByRole('button', { name: /The Example Show/ })
    // A captive network: the backend can't be reached, though the device says it is online.
    act(() => data.goOffline())
    data.seedPodcast('https://feeds.example.com/other.xml', { title: 'Another Show' })
    act(() => data.goOnline())

    await setIphoneVisibility(app, 'visible')

    expect(await app.ui.findByRole('button', { name: /Another Show/ })).toBeInTheDocument()
  })
})

describe('the same episode changed on two devices', () => {
  const at = (time: string) => vi.setSystemTime(new Date(`2026-11-14T${time}:00.000Z`))

  // The other device is the backend's own view here, as the phone's is its
  // `anotherDevice`. Playing an episode there to a place, and pausing, saves that place.

  it('keeps the later change, though the earlier one reached the backend last', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    const { data, podcastId, firstId } = await backendWithShow()
    const phoneData = data.anotherDevice()
    const phoneDevice = new FakeDevice()
    const phone = await prepareIphoneForFlight(phoneData, phoneDevice)
    goOffline(phoneData, phoneDevice)
    at('10:00')
    await chooseAction(phone.user, phone.row(first.title), 'Mark played')

    at('12:00')
    await saveOn(data, firstId, podcastId, { positionSeconds: 900 })

    at('14:00')
    goOnline(phoneData, phoneDevice)

    await waitFor(() => expect(within(phone.row(first.title)).queryByText('Played')).not.toBeInTheDocument())
    expect(data.savedState(firstId)).toMatchObject({ positionSeconds: 900, played: false })
    expect(within(phone.row(first.title)).getByText('30 min left')).toBeInTheDocument()
  })

  it('keeps a change made offline when it is the later one', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    const { data, podcastId, firstId } = await backendWithShow()
    const phoneData = data.anotherDevice()
    const phoneDevice = new FakeDevice()
    const phone = await prepareIphoneForFlight(phoneData, phoneDevice)
    at('10:00')
    await saveOn(data, firstId, podcastId, { positionSeconds: 900 })

    goOffline(phoneData, phoneDevice)
    at('12:00')
    await chooseAction(phone.user, phone.row(first.title), 'Mark played')
    at('14:00')
    goOnline(phoneData, phoneDevice)

    await waitFor(() => expect(data.savedState(firstId)).toMatchObject({ played: true }))
    expect(within(phone.row(first.title)).getByText('Played')).toBeInTheDocument()
  })
})

it('keeps an expired library through another launch, then clears it before a different listener opens TinCan', async () => {
  const { data, firstId, secondId } = await backendWithShow()
  const device = new FakeDevice()
  const before = await prepareIphoneForFlight(data, device)
  before.auth.expireSession({ renewable: false })
  goOffline(data, device)
  const expired = before.relaunch()
  await expired.openShow()
  await chooseAction(expired.user, expired.row(second.title), 'Add to queue')
  await expired.tap(first.title)
  await playTo(expired.native, 115)
  goOnline(data, device)
  await expired.ui.findByRole('status', { name: 'Session expired' })
  goOffline(data, device)

  const again = expired.relaunch()
  await again.openShow()
  expect(again.miniPlayer()).toHaveTextContent(first.title)
  expect(within(again.row(second.title)).getByText('Queued')).toBeVisible()
  expect(again.playButton(first.title)).toBeEnabled()
  const other = { email: 'other@example.com', password: 'another password' }
  vi.spyOn(again.auth, 'signIn').mockImplementationOnce(fakeAuth(other).signIn)
  act(() => device.goOnline())
  await again.user.click(await again.ui.findByRole('button', { name: 'Sign in' }))
  await again.user.type(again.ui.getByLabelText('Email'), other.email)
  await again.user.type(again.ui.getByLabelText('Password'), other.password)
  await again.user.click(again.ui.getByRole('button', { name: 'Sign in' }))
  await openLibrary(again.user, again.ui)
  expect(again.ui.queryByText(show.title)).toBeNull()
  expect(again.ui.queryByRole('region', { name: 'Mini player' })).toBeNull()
  expect(again.native.audio.queue).toEqual([])
  expect(again.native.changes.stored).toEqual([])
  expect(data.savedState(firstId)).toBeUndefined()
  expect(data.savedState(secondId)).toBeUndefined()
})

it('rechecks the listener before replay when a reconnect finds a replacement session', async () => {
  const { data } = await backendWithShow()
  const device = new FakeDevice()
  const firstLaunch = await prepareIphoneForFlight(data, device)
  firstLaunch.auth.expireSession()
  goOffline(data, device)
  const offline = firstLaunch.relaunch()
  await offline.openShow()
  await chooseAction(offline.user, offline.row(first.title), 'Mark played')
  const replacement = { email: 'other@example.com', password: 'another password' }
  await fakeAuth(replacement).signIn(replacement.email, replacement.password)
  act(() => device.goOnline())
  expect(await offline.ui.findByRole('heading', { name: 'Latest episodes' })).toBeVisible()
  expect(offline.ui.queryByText(first.title)).toBeNull()
  act(() => data.goOnline())
  await setIphoneVisibility(offline, 'visible')
  expect(data.stateWrites()).toEqual([])
})

it('holds a change made while the open app was offline if renewal is refused on return', async () => {
  const { data } = await backendWithShow()
  const device = new FakeDevice()
  const app = await prepareIphoneForFlight(data, device)
  goOffline(data, device)
  app.auth.expireSession({ renewable: false })
  await chooseAction(app.user, app.row(first.title), 'Mark played')
  goOnline(data, device)
  await app.ui.findByRole('status', { name: 'Session expired' })
  expect(data.stateWrites()).toEqual([])
  expect(within(app.row(first.title)).getByText('Played')).toBeVisible()
})
