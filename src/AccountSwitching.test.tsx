import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it, vi } from 'vitest'
import { App } from './App'
import type { DataApi, Player } from './services'
import { fakeAuth, fakeDataApi, FakeDevice, fakeIphoneServices, FakeNativeBridge } from './test/fakes'
import { download, startDownload } from './test/nativePlayback'
import { owner, first, show, second } from './test/shows'
import { chooseAction, closeSheet, episodeRow, openActions, openExampleShow, openLibrary, pauses, plays, pull, signOutFromSettings } from './test/ui'

const other = { email: 'other@example.com', password: 'different password' }
const skipping = { name: 'Automatically skip ads' }

/** Each API request goes to the library that was signed in when it began. */
async function phone(beforeUnsubscribing?: Promise<void>, pilot?: () => Promise<boolean>, preparedEpisodes?: DataApi['preparedEpisodes']) {
  const device = new FakeDevice()
  const one = fakeDataApi()
  const two = fakeDataApi()
  const unsubscribe = one.unsubscribe
  if (beforeUnsubscribing) one.unsubscribe = async (id) => {
    await beforeUnsubscribing
    return unsubscribe(id)
  }
  const podcast = one.seedPodcast('https://example.com/feed', show)
  const [episode] = one.ingest(podcast, [first, second])
  const auth = fakeAuth(owner, { device })
  await auth.signIn(owner.email, owner.password)
  let backend = one
  const signIn = async (email: string, password: string) => {
    const result = await fakeAuth(email === owner.email ? owner : other).signIn(email, password)
    if (result.ok) backend = email === owner.email ? one : two
    return result
  }
  let late = () => {}
  const data: DataApi = new Proxy(one, {
    get(_, key: keyof DataApi) {
      if (key === 'preparedEpisodes') return preparedEpisodes
      if (key === 'observePodcasts' && backend === one) {
        const observe: DataApi['observePodcasts'] = (observer) => one.observePodcasts({
          ...observer,
          next(value) {
            late = () => observer.next(value)
            observer.next(value)
          },
        })
        return observe
      }
      return backend[key]
    },
  })
  let player!: Player
  function launch(native: FakeNativeBridge) {
    const services = fakeIphoneServices({
      auth: {
        ...auth, signIn, storedSession: () => auth.storedSession(),
        refreshPreparedAccess: pilot && (async () => backend === one && pilot()),
      },
      device, native, data,
    })
    player = services.player
    const { unmount } = render(<App services={services} />)
    return ({ pageOnly = false } = {}) => {
      const next = pageOnly ? native : native.endApp()
      unmount()
      launch(next)
    }
  }
  const native = new FakeNativeBridge()
  const restart = launch(native)
  const user = userEvent.setup()
  await openExampleShow(user)
  return {
    get player() { return player },
    one, two, episode, user, native, restart, auth, device, deliverLate: () => late(),
    async login(account: typeof owner) {
      await user.type(await screen.findByLabelText('Email'), account.email)
      await user.type(screen.getByLabelText('Password'), account.password)
      await user.click(screen.getByRole('button', { name: 'Sign in' }))
      await screen.findByRole('heading', { name: 'Latest' })
    },
    async signOut() {
      await signOutFromSettings(user)
    },
  }
}

it.each(['sign out', 'expiry'])('keeps device skip intervals through %s and a different login', async reason => {
  const app = await phone()
  const skips = { back: 5, forward: 15 }
  await act(async () => {
    app.player.setSkip('back', skips.back)
    app.player.setSkip('forward', skips.forward)
  })
  if (reason === 'sign out') await app.signOut()
  else {
    act(() => app.device.goOffline())
    app.auth.expireSession({ renewable: false })
    act(() => app.device.goOnline())
    const notice = await screen.findByRole('status', { name: 'Session expired' })
    await app.user.click(within(notice).getByRole('button', { name: 'Sign in' }))
  }
  await app.login(other)
  expect(app.player.getState().skip).toEqual(skips)
  await waitFor(() => expect(app.native.audio.skip).toEqual(skips))
  await app.signOut()
  await app.login(owner)
  expect(app.player.getState().skip).toEqual(skips)
})

it('moves existing skip choices out of the library before sign-out can erase them', async () => {
  const app = await phone()
  const skips = { back: 5, forward: 15 }
  app.device.library(owner).set('tincan.skipSeconds', JSON.stringify(skips))
  app.restart()
  await waitFor(() => expect(app.player.getState().skip).toEqual(skips))
  await app.signOut()
  await app.login(owner)
  expect(app.player.getState().skip).toEqual(skips)
})

it('never carries a delayed ad-free list into a library with the same show and episode IDs', async () => {
  let finish!: (value: ReadonlyMap<string, number>) => void
  const read = vi.fn(() => new Promise<ReadonlyMap<string, number>>(resolve => { finish = resolve }))
  const app = await phone(undefined, async () => true, read)
  expect(read).toHaveBeenCalledTimes(1)
  app.two.ingest(app.two.seedPodcast('https://example.com/feed', show), [{ ...first, id: app.episode }])
  await app.signOut()
  await app.login(other)
  await openExampleShow(app.user)
  await act(async () => finish(new Map([[app.episode, Math.floor(Date.now() / 1000) + 600]])))
  expect(within(episodeRow(first.title)).queryByText(/Ad-free/)).toBeNull()
  expect(read).toHaveBeenCalledTimes(1)
})

it('restarts a playing download from the publisher through Play Original and keeps the download intact', async () => {
  const app = await phone(undefined, async () => true)
  const { user, native } = app
  const row = () => episodeRow(first.title)
  await download(app, first.title, row())
  const copy = native.downloads.of(first.title)?.url
  expect(copy).toBeTruthy()
  await user.click(within(row()).getByRole('button', { name: plays(first.title) }))
  expect(native.audio.localCopy).toBe(copy)
  act(() => native.audio.playTo(120))
  await chooseAction(user, row(), 'Play Original')
  expect(native.audio.publisherOnly).toBe(true)
  expect(native.audio.localCopy).toBeNull()
  expect(native.audio.loaded).toMatchObject({ episode: { enclosureUrl: first.enclosureUrl }, position: 0, status: 'waiting' })
  expect(screen.queryByRole('button', { name: 'Undo Skip' })).toBeNull()
  act(() => native.audio.playTo(12))
  await user.click(within(row()).getByRole('button', { name: pauses(first.title) }))
  await user.click(within(row()).getByRole('button', { name: plays(first.title) }))
  expect(native.audio.localCopy).toBeNull()
  expect(native.audio.loaded?.position).toBe(12)
  await user.click(within(episodeRow(second.title)).getByRole('button', { name: plays(second.title) }))
  await user.click(within(row()).getByRole('button', { name: plays(first.title) }))
  expect(native.audio.publisherOnly).toBe(false)
  expect(native.audio.localCopy).toBe(copy)
})

it('preserves the saved position if the publisher fails to open, even with automatic skipping off', async () => {
  const { user, native, episode, one } = await phone(undefined, async () => true)
  await user.click(within(episodeRow(first.title)).getByRole('button', { name: plays(first.title) }))
  await act(async () => native.audio.pauseByItself(285))
  await waitFor(() => expect(one.savedState(episode)?.positionSeconds).toBe(285))
  await user.click(screen.getByRole('button', { name: 'Settings' }))
  await user.click(await screen.findByRole('switch', skipping))
  expect(native.audio.automaticAdSkipping).toBe(false)
  await openExampleShow(user)
  await chooseAction(user, episodeRow(first.title), 'Play Original')
  expect(native.audio.publisherOnly).toBe(true)
  expect(native.audio.loaded?.position).toBe(0)
  await act(async () => native.audio.fail())
  expect(one.savedState(episode)?.positionSeconds).toBe(285)
})

it('plays the selected original from its queue menu and leaves the next episode on normal playback', async () => {
  const { user, native } = await phone(undefined, async () => true)
  await chooseAction(user, episodeRow(second.title), 'Add to queue')
  await chooseAction(user, episodeRow(first.title), 'Add to queue')
  await user.click(screen.getByRole('button', { name: 'Queue' }))
  const queue = within(await screen.findByRole('list', { name: 'Queued episodes' }))
  await chooseAction(user, queue.getAllByRole('listitem')[0], 'Play Original')
  expect(native.audio.publisherOnly).toBe(true)
  expect(native.audio.loaded).toMatchObject({ episode: { enclosureUrl: second.enclosureUrl }, position: 0, status: 'waiting' })
  expect(queue.getAllByRole('listitem')).toHaveLength(1)
  expect(queue.getByRole('heading')).toHaveTextContent(first.title)
  await act(async () => native.audio.playToEnd())
  expect(native.audio.loaded?.episode?.title).toBe(first.title)
  expect(native.audio.publisherOnly).toBe(false)
})

it('only offers Play Original to the eligible online listener, even when the episode is downloaded', async () => {
  const app = await phone(undefined, async () => true)
  const { user, device } = app
  app.two.ingest(app.two.seedPodcast('https://example.com/feed', show), [first])
  await download(app, first.title, episodeRow(first.title))
  await openActions(user, episodeRow(first.title))
  const original = () => screen.queryByRole('button', { name: 'Play Original' })
  expect(original()).toBeVisible()
  act(() => device.goOffline())
  expect(original()).toBeNull()
  act(() => device.goOnline())
  expect(original()).toBeVisible()
  await closeSheet(user)
  await app.signOut()
  await app.login(other)
  await openExampleShow(user)
  await openActions(user, episodeRow(first.title))
  expect(original()).toBeNull()
})

it('offers Undo Skip only for the latest automatic skip and clears it on account change', async () => {
  const app = await phone(undefined, async () => true)
  const { user, native } = app
  await user.click(within(episodeRow(first.title)).getByRole('button', { name: plays(first.title) }))
  const undo = () => screen.queryByRole('button', { name: 'Undo Skip' })
  act(() => native.audio.playTo(12))
  expect(undo()).toBeNull()
  act(() => native.audio.skippedAd('a', 12, 20))
  expect(undo()).toBeVisible()
  act(() => native.audio.skippedAd('b', 23, 28))
  await user.click(screen.getByRole('button', { name: 'Undo Skip' }))
  expect(native.audio.loaded?.position).toBe(23)
  expect(undo()).toBeNull()
  act(() => native.audio.skippedAd('c', 31, 40))
  expect(undo()).toBeVisible()
  await app.signOut()
  await app.login(other)
  expect(undo()).toBeNull()
})

it('rejects an Undo that reaches native audio after another skip and dismisses the next action on rewind', async () => {
  const { user, native } = await phone(undefined, async () => true)
  await user.click(within(episodeRow(first.title)).getByRole('button', { name: plays(first.title) }))
  await user.click(within(screen.getByRole('region', { name: 'Mini player' })).getByRole('button', { name: new RegExp(first.title) }))
  act(() => {
    native.audio.playTo(10, 3600)
    native.audio.skippedAd('old', 10, 35)
    native.audio.holdCommands()
  })
  await user.click(screen.getByRole('button', { name: 'Undo Skip' }))
  await act(async () => {
    native.audio.skippedAd('new', 38, 62)
    native.audio.releaseCommands()
  })
  expect(native.audio.loaded?.position).toBe(62)
  expect(screen.getByRole('button', { name: 'Undo Skip' })).toBeVisible()
  await user.click(screen.getByRole('button', { name: 'Skip back 15 seconds' }))
  expect(native.audio.manualPosition).toBe(47)
  expect(screen.queryByRole('button', { name: 'Undo Skip' })).toBeNull()
})

it('hides a stale native Undo report for an ineligible listener', async () => {
  const { user, native } = await phone(undefined, async () => false)
  await user.click(within(episodeRow(first.title)).getByRole('button', { name: plays(first.title) }))
  act(() => native.audio.skippedAd('stale', 12, 20))
  expect(screen.queryByRole('button', { name: 'Undo Skip' })).toBeNull()
})

it('offers automatic ad skipping only to the pilot, on by default, even with identical subscriptions', async () => {
  const app = await phone(undefined, async () => true)
  app.two.ingest(app.two.seedPodcast('https://example.com/feed', show), [first])
  await app.user.click(screen.getByRole('button', { name: 'Settings' }))
  expect(await screen.findByRole('switch', skipping)).toBeChecked()
  await app.signOut()
  await app.login(other)
  await openExampleShow(app.user)
  await app.user.click(screen.getByRole('button', { name: 'Settings' }))
  expect(screen.queryByRole('switch', skipping)).toBeNull()
})

it('applies the current Listener’s pilot access and choice to native playback', async () => {
  let allowed = true
  const { user, native, device } = await phone(undefined, async () => allowed)
  await user.click(screen.getByRole('button', { name: 'Settings' }))
  const toggle = await screen.findByRole('switch', skipping)
  expect(native.audio.automaticAdSkipping).toBe(true)
  await user.click(toggle)
  expect(native.audio.automaticAdSkipping).toBe(false)
  await user.click(toggle)
  expect(native.audio.automaticAdSkipping).toBe(true)
  allowed = false
  act(() => {
    device.goOffline()
    device.goOnline()
  })
  await waitFor(() => expect(native.audio.automaticAdSkipping).toBe(false))
})

it.each([true, false])('restores skipping=%s after native playback rejects the cached choice on page load', async enabled => {
  const pilot = vi.fn(async () => true)
  const app = await phone(undefined, pilot)
  const { user, native } = app
  await user.click(screen.getByRole('button', { name: 'Settings' }))
  const toggle = await screen.findByRole('switch', skipping)
  if (!enabled) await user.click(toggle)

  // The web page restarts while the player survives with the wrong setting.
  native.audio.automaticAdSkipping = !enabled
  native.audio.refuseNext('setAutomaticAdSkipping')
  let resolve!: (allowed: boolean) => void
  pilot.mockReturnValueOnce(new Promise<boolean>(done => { resolve = done }))
  app.restart({ pageOnly: true })
  await user.click(await screen.findByRole('button', { name: 'Settings' }))
  expect(await screen.findByRole('switch', { ...skipping, checked: enabled })).toBeVisible()
  expect(native.audio.automaticAdSkipping).toBe(!enabled)

  await act(async () => resolve(true))
  expect(native.audio.automaticAdSkipping).toBe(enabled)
})

it('retries the choice made while the eligibility check was in flight', async () => {
  const pilot = vi.fn(async () => true)
  const { user, device, native } = await phone(undefined, pilot)
  await user.click(screen.getByRole('button', { name: 'Settings' }))
  const toggle = await screen.findByRole('switch', skipping)
  let resolve!: (allowed: boolean) => void
  pilot.mockReturnValueOnce(new Promise<boolean>(done => { resolve = done }))
  await act(async () => device.goOnline())
  native.audio.refuseNext('setAutomaticAdSkipping')
  await user.click(toggle)
  expect(toggle).not.toBeChecked()
  expect(native.audio.automaticAdSkipping).toBe(true)
  await act(async () => resolve(true))
  expect(native.audio.automaticAdSkipping).toBe(false)
})

it('keeps the pilot’s choice offline without changing downloads, queue or listening state', async () => {
  const app = await phone(undefined, async () => true)
  const { user, one, device } = app
  await download(app, first.title, episodeRow(first.title))
  await chooseAction(user, episodeRow(first.title), 'Add to queue')
  const writes = [...one.stateWrites()]
  await user.click(screen.getByRole('button', { name: 'Settings' }))
  await user.click(await screen.findByRole('switch', skipping))
  expect(screen.getByRole('switch', skipping)).not.toBeChecked()
  act(() => {
    one.goOffline()
    device.goOffline()
  })
  app.restart()
  await user.click(await screen.findByRole('button', { name: 'Settings' }))
  expect(await screen.findByRole('switch', skipping)).not.toBeChecked()
  await openExampleShow(user)
  expect(await within(episodeRow(first.title)).findByText('Downloaded')).toBeVisible()
  expect(within(episodeRow(first.title)).getByText('Queued')).toBeVisible()
  expect(one.stateWrites()).toEqual(writes)
})

it('hides skipping on revocation after reconnect and restores the choice only after reactivation', async () => {
  let allowed = true
  const app = await phone(undefined, async () => allowed)
  await app.user.click(screen.getByRole('button', { name: 'Settings' }))
  await app.user.click(await screen.findByRole('switch', skipping))
  function reconnect(enabled: boolean) {
    allowed = enabled
    act(() => {
      app.device.goOffline()
      app.device.goOnline()
    })
  }
  reconnect(false)
  await waitFor(() => expect(screen.queryByRole('switch', skipping)).toBeNull())
  reconnect(true)
  expect(await screen.findByRole('switch', skipping)).not.toBeChecked()
})

it('ignores an older eligibility reply after a pull to refresh revokes the pilot', async () => {
  let resolve!: (allowed: boolean) => void
  const pilot = vi.fn(async () => true)
  const app = await phone(undefined, pilot)
  await app.user.click(screen.getByRole('button', { name: 'Settings' }))
  expect(await screen.findByRole('switch', skipping)).toBeChecked()
  pilot.mockClear().mockReturnValueOnce(new Promise<boolean>((done) => { resolve = done }))
  await act(async () => app.device.goOnline())
  expect(pilot).toHaveBeenCalledOnce()
  pilot.mockResolvedValue(false)
  await openLibrary(app.user)
  await pull(300)
  await app.user.click(screen.getByRole('button', { name: 'Settings' }))
  await waitFor(() => expect(screen.queryByRole('switch', skipping)).toBeNull())
  await act(async () => resolve(true))
  expect(screen.queryByRole('switch', skipping)).toBeNull()
  expect(app.native.audio.automaticAdSkipping).toBe(false)
})

it('preserves opting out when the keychain reveals the pilot only after launch', async () => {
  const app = await phone(undefined, async () => true)
  await app.user.click(screen.getByRole('button', { name: 'Settings' }))
  await app.user.click(await screen.findByRole('switch', skipping))
  app.native.tokens.unreadable = true
  app.restart()
  await app.user.click(await screen.findByRole('button', { name: 'Settings' }))
  expect(screen.queryByRole('switch', skipping)).toBeNull()
  app.native.tokens.unreadable = false
  await act(async () => app.device.goOnline())
  expect(await screen.findByRole('switch', skipping)).not.toBeChecked()
})

it('discards the pilot’s choice and an in-flight grant when switching accounts', async () => {
  let resolve!: (allowed: boolean) => void
  const late = new Promise<boolean>((done) => { resolve = done })
  const pilot = vi.fn(async () => true)
  const app = await phone(undefined, pilot)
  await app.user.click(screen.getByRole('button', { name: 'Settings' }))
  await app.user.click(await screen.findByRole('switch', skipping))
  pilot.mockClear().mockReturnValueOnce(late)
  await act(async () => app.device.goOnline())
  expect(pilot).toHaveBeenCalledOnce()
  await app.signOut()
  await app.login(other)
  await act(async () => resolve(true))
  expect(app.native.audio.automaticAdSkipping).toBe(false)
  act(() => app.device.goOffline())
  app.restart()
  await app.user.click(await screen.findByRole('button', { name: 'Settings' }))
  expect(screen.queryByRole('switch', skipping)).toBeNull()
  await act(async () => app.device.goOnline())
  await app.signOut()
  await app.login(owner)
  await app.user.click(screen.getByRole('button', { name: 'Settings' }))
  expect(await screen.findByRole('switch', skipping)).toBeChecked()
})

it('rejects a late library snapshot, lock-screen report and follow-up save after the next login', async () => {
  const app = await phone()
  const { user, native, one, two } = app
  await user.click(within(episodeRow(first.title)).getByRole('button', { name: plays(first.title) }))
  one.holdSaves()
  await chooseAction(user, episodeRow(first.title), 'Mark played')
  await chooseAction(user, episodeRow(first.title), 'Add to queue')
  native.audio.holdReports()
  act(() => native.audio.playTo(203))

  await app.signOut()
  await app.login(other)
  await openLibrary(user)
  await act(async () => {
    app.deliverLate()
    native.audio.releaseReports()
    one.releaseSaves()
  })
  expect(screen.queryByText(show.title)).toBeNull()
  expect(screen.queryByRole('region', { name: 'Mini player' })).toBeNull()
  expect(native.audio.loaded).toBeNull()
  expect(native.audio.queue).toEqual([])
  expect(two.stateWrites()).toEqual([])
  expect(one.savedState(app.episode)).toMatchObject({ played: true, queueOrder: null })

  await app.signOut()
  await app.login(owner)
  await openExampleShow(user)
  expect(await within(episodeRow(first.title)).findByText('Played')).toBeVisible()
  expect(within(episodeRow(first.title)).queryByText('Queued')).toBeNull()
})

it('keeps the device closed across a restart until the old native changes can be cleared', async () => {
  const app = await phone()
  const { user, native } = app
  await user.click(within(episodeRow(first.title)).getByRole('button', { name: plays(first.title) }))
  act(() => native.audio.playTo(99))
  native.changes.refuseRemoving = true
  await app.signOut()
  expect(await screen.findByRole('alert')).toHaveTextContent(/Try again/)
  expect(native.audio.loaded).toBeNull()
  expect(native.changes.stored).toHaveLength(1)
  app.restart()
  await screen.findByRole('alert')
  expect(screen.queryByLabelText('Email')).toBeNull()
  expect(screen.queryByRole('navigation')).toBeNull()
  native.changes.refuseRemoving = false
  await user.click(screen.getByRole('button', { name: 'Retry' }))
  await app.login(other)
  await waitFor(() => expect(native.changes.stored).toEqual([]))
  expect(app.two.stateWrites()).toEqual([])
  expect(screen.queryByRole('region', { name: 'Mini player' })).toBeNull()
})

it('ignores a remote control already dispatched for another listener playing the same episode', async () => {
  const app = await phone()
  app.two.ingest(app.two.seedPodcast('https://example.com/feed', show), [first])
  const play = async () => {
    await app.user.click(within(episodeRow(first.title)).getByRole('button', { name: plays(first.title) }))
    act(() => app.native.audio.playTo(20))
  }
  await play()
  const lateSkip = app.native.audio.dispatchControl('skipForward')
  await app.signOut()
  await app.login(other)
  await openExampleShow(app.user)
  await play()
  await act(async () => lateSkip())
  expect(app.native.audio.loaded?.position).toBe(20)
  expect(app.two.stateWrites()).toEqual([])
})

it('leaves no episode history in the playback log for the next listener', async () => {
  const app = await phone()
  app.native.log.write('player paused', new Date().toISOString(), 'previous-episode')
  await app.signOut()
  await app.login(other)
  await app.user.click(screen.getByRole('button', { name: 'Settings' }))
  await app.user.click(screen.getByRole('button', { name: 'Copy playback log' }))
  expect(await navigator.clipboard.readText()).not.toContain('previous-episode')
})

it('waits for a durable handover if the replacement login cannot be saved', async () => {
  const app = await phone()
  act(() => app.device.goOffline())
  app.auth.expireSession({ renewable: false })
  act(() => app.device.goOnline())
  const notice = await screen.findByRole('status', { name: 'Session expired' })
  await app.user.click(within(notice).getByRole('button', { name: 'Sign in' }))
  app.native.tokens.unwritable = true
  await app.user.type(await screen.findByLabelText('Email'), other.email)
  await app.user.type(screen.getByLabelText('Password'), other.password)
  await app.user.click(screen.getByRole('button', { name: 'Sign in' }))
  await screen.findByRole('alert')
  expect(screen.queryByRole('navigation')).toBeNull()
  app.native.tokens.unwritable = false
  await app.user.click(screen.getByRole('button', { name: 'Retry' }))
  await screen.findByRole('heading', { name: 'Latest' })
  expect(screen.queryByText(first.title)).toBeNull()
})

it('ignores a previous session check that finishes after a different login', async () => {
  const app = await phone()
  const id = app.two.seedPodcast('https://example.com/feed', show)
  const [episode] = app.two.ingest(id, [first])
  const earlier = await app.auth.storedSession()
  let finish!: () => void
  const held = new Promise<void>((resolve) => { finish = resolve })
  app.auth.storedSession = async () => {
    await held
    return earlier
  }
  await act(async () => app.device.goOnline())
  await app.signOut()
  await app.login(other)
  await openExampleShow(app.user)
  await act(async () => finish())
  await chooseAction(app.user, episodeRow(first.title), 'Mark played')
  await waitFor(() => expect(app.two.savedState(episode)?.played).toBe(true))
  expect(app.one.savedState(app.episode)).toBeUndefined()
})

it('a late unsubscribe cannot erase unsynced edits in a fresh login', async () => {
  let finish!: () => void
  const app = await phone(new Promise<void>((resolve) => { finish = resolve }))
  const { user, one } = app
  await act(async () => {
    one.ingest(one.seedPodcast('https://example.com/other', { title: 'Another show' }), [second])
  })
  await user.click(screen.getByRole('button', { name: 'Show details' }))
  await user.click(screen.getByRole('button', { name: 'Unsubscribe' }))
  await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Unsubscribe' }))
  await app.signOut()
  await app.login(owner)
  async function openAnother() {
    await openLibrary(user)
    await user.click(await screen.findByRole('button', { name: /Another show/ }))
    await screen.findByRole('list', { name: 'Episodes' })
  }
  await openAnother()
  one.holdSaves()
  await chooseAction(user, episodeRow(second.title), 'Mark played')
  await act(async () => finish())
  act(() => {
    one.goOffline()
    app.device.goOffline()
  })
  app.restart()
  await openAnother()
  expect(within(episodeRow(second.title)).getByText('Played')).toBeVisible()
})

it('keeps delayed downloads out of the next listener’s badges, queue and playback after expiry', async () => {
  const app = await phone()
  const { user, native, auth, device } = app
  app.two.ingest(app.two.seedPodcast('https://example.com/feed', show), [first, second])
  await download(app, first.title, episodeRow(first.title))
  const report = native.downloads.delayReport()
  const release = native.downloads.holdStarting()
  await startDownload(app, episodeRow(second.title))
  act(() => device.goOffline())
  auth.expireSession({ renewable: false })
  act(() => device.goOnline())
  const notice = await screen.findByRole('status', { name: 'Session expired' })
  await user.click(within(notice).getByRole('button', { name: 'Sign in' }))
  const read = native.downloads.holdReading()
  await app.login(other)
  await openExampleShow(user)
  await act(async () => {
    release()
    report()
  })
  expect(native.downloads.running()).toEqual([])
  expect(screen.queryByText('Downloaded')).toBeNull()
  await user.click(screen.getByRole('button', { name: 'Downloads' }))
  expect(screen.getByText('Nothing is downloaded to this device.')).toBeVisible()
  await act(async () => read())
  await openExampleShow(user)
  await chooseAction(user, episodeRow(first.title), 'Add to queue')
  await user.click(within(episodeRow(second.title)).getByRole('button', { name: plays(second.title) }))
  await waitFor(() => expect(native.audio.queue).toMatchObject([{ localCopy: null }]))
  act(() => native.audio.playToEnd())
  expect(native.audio.loaded?.episode?.title).toBe(first.title)
  expect(native.audio.localCopy).toBeNull()
})

it('finds a download that finished in the background while the same listener signed back in', async () => {
  const app = await phone()
  const { user, native, auth, device } = app
  await startDownload(app, episodeRow(first.title))
  act(() => device.goOffline())
  auth.expireSession({ renewable: false })
  act(() => device.goOnline())
  const notice = await screen.findByRole('status', { name: 'Session expired' })
  await user.click(within(notice).getByRole('button', { name: 'Sign in' }))
  await screen.findByLabelText('Password')
  native.background(true)
  native.downloads.finish(first.title)
  native.background(false)
  await app.login(owner)
  await openExampleShow(user)
  expect(within(episodeRow(first.title)).getByText('Downloaded')).toBeVisible()
  await user.click(within(episodeRow(first.title)).getByRole('button', { name: plays(first.title) }))
  expect(native.audio.localCopy).not.toBeNull()
})

it('discards delayed sequence checkpoints and playback reports across a change of account', async () => {
  const app = await phone()
  const { user, native } = app
  app.two.ingest(app.two.seedPodcast('https://example.com/feed', show), [first, second])
  await chooseAction(user, episodeRow(first.title), 'Play from here')
  await act(async () => native.audio.pauseByItself(930))
  expect(await screen.findByRole('button', { name: /Continue listening.*15:30/ })).toBeVisible()
  native.changes.holdReads()
  act(() => native.audio.scrubTo(870))
  native.audio.holdReports()
  act(() => native.audio.playTo(880))
  await app.signOut()
  await app.login(other)
  await openExampleShow(user)
  await act(async () => {
    native.changes.releaseReads()
    native.audio.releaseReports()
  })
  expect(screen.queryByRole('region', { name: 'Mini player' })).toBeNull()
  expect(screen.queryByRole('button', { name: /Continue listening/ })).toBeNull()
  expect(native.changes.stored).toEqual([])
  expect(app.two.stateWrites()).toEqual([])
})

it('rejects a previous login’s late sequence answer and restores each listener’s own place on the same feed', async () => {
  const app = await phone()
  const { one, two, user, native } = app
  const title = 'A different listener’s copy'
  const podcastId = two.seedPodcast('https://example.com/feed', show)
  const [episodeId] = two.ingest(podcastId, [{ ...first, title }, second])
  await two.saveSequence({ podcastId, episodeId, position: 75, state: 'playing', changedAt: new Date().toISOString() })
  const save = one.saveSequence
  let release = () => {}
  const waiting = new Promise<void>(resolve => { release = resolve })
  one.saveSequence = async change => {
    const answer = await save(change)
    if (change.position === 930) await waiting
    return answer
  }
  await chooseAction(user, episodeRow(first.title), 'Play from here')
  await act(async () => native.audio.pauseByItself(930))
  await app.signOut()
  await app.login(other)
  await openExampleShow(user)
  await act(async () => { release(); app.deliverLate() })
  expect(await screen.findByRole('button', { name: /Continue listening.*different listener.*1:15/ })).toBeVisible()
  expect(screen.queryByText(first.title)).toBeNull()
  expect(screen.queryByText(/15:30/)).toBeNull()
  expect(screen.queryByRole('region', { name: 'Mini player' })).toBeNull()
  await app.signOut()
  await app.login(owner)
  await openExampleShow(user)
  expect(await screen.findByRole('button', { name: /Continue listening.*Beginning.*15:30/ })).toBeVisible()
  expect(screen.queryByText(title)).toBeNull()
})

it('rejects an upgrade receipt delivered after the authenticated listener changes', async () => {
  const device = new FakeDevice()
  const auth = fakeAuth(owner, { device })
  let reply!: (id: string) => void
  const receipt = new Promise<string>(resolve => { reply = resolve })
  const services = fakeIphoneServices({
    auth: { ...auth, originalListener: () => receipt },
    data: fakeDataApi(),
    device,
  })
  await auth.signIn(owner.email, owner.password)
  await services.auth.storedSession()
  const original = 'fake-' + owner.email
  expect(services.listenerId()).toBe(original)
  const upgrade = services.upgradeReady()

  // The original request was valid. Only the response belongs to the old login.
  await fakeAuth(other).signIn(other.email, other.password)
  await services.auth.storedSession()
  expect(services.listenerId()).toBe('fake-' + other.email)
  reply(original)
  expect(await upgrade).toBe(false)
})

it('rejects both prepared audio settings from a replaced page or listener', async () => {
  const native = new FakeNativeBridge()
  const audio = native.openPage().audio
  await audio.bindAccount({ command: 'first', owner: 'one' })
  await audio.setAutomaticAdSkipping({ owner: 'one', enabled: true })
  await audio.bindAccount({ command: 'second', owner: 'two' })
  const stale = () => [
    audio.configurePrepared({ owner: 'one' }),
    audio.setAutomaticAdSkipping({ owner: 'one', enabled: true }),
  ]
  await Promise.all(stale().map(answer => expect(answer).rejects.toMatchObject({ code: 'OWNER_MISMATCH' })))
  expect(native.audio.automaticAdSkipping).toBe(false)
  native.openPage()
  await Promise.all(stale().map(answer => expect(answer).rejects.toMatchObject({ code: 'REPLACED' })))
})
