import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it, vi } from 'vitest'
import { App } from './App'
import { libraryStorage, prepareLibrary } from './libraryStorage'
import { fakeAuth, fakeDataApi, FakeDevice, fakeIphoneServices, FakeNativeBridge } from './test/fakes'
import { startDownload } from './test/nativePlayback'
import { first, owner, show } from './test/shows'
import { openExampleShow, openLibrary } from './test/ui'

const guest = { email: 'guest@example.com', password: 'guest passphrase' }
const original = `fake-${owner.email}`
const invited = `fake-${guest.email}`

// Private library upgrade: proof, not sign-in order, assigns unlabelled records. A failed copy is restartable.
it('quarantines the old library, resumes a partial copy and never restores an acknowledged change', () => {
  const { storage, logText } = new FakeDevice()
  const before = JSON.stringify([first])
  const change = JSON.stringify({ changes: [{ episodeId: 'wind', podcastId: 'coast', played: true }], episodes: [] })
  storage.set('copy:episodes:coast', before)
  storage.set('unsynced', change)
  prepareLibrary(storage, invited, false, logText)
  expect(libraryStorage(storage, invited).keys()).toEqual(['ready'])
  const write = storage.set.bind(storage)
  const interrupted = vi.spyOn(storage, 'set').mockImplementation((key, value) => {
    if (key.endsWith(':unsynced')) throw new Error('Interrupted')
    write(key, value)
  })
  expect(() => prepareLibrary(storage, original, true, logText)).toThrow('Interrupted')
  expect(storage.get('unsynced')).toBe(change)
  const library = libraryStorage(storage, original)
  expect(library.get('ready')).toBeNull()
  interrupted.mockRestore()
  expect(() => prepareLibrary(storage, invited, true, logText)).toThrow('Conflicting')
  prepareLibrary(storage, original, true, logText)
  expect(library.get('unsynced')).toBe(change)
  expect(library.get('copy:episodes:coast')).toBe(before)
  library.remove('unsynced')
  prepareLibrary(storage, original, true, logText)
  expect(library.get('unsynced')).toBeNull()
})

it('keeps the guest podcast-only offline and returns a late download and the shelf controls only to their owner', async () => {
  const device = new FakeDevice()
  const native = new FakeNativeBridge()
  const home = fakeDataApi()
  const away = fakeDataApi()
  const books = vi.spyOn(away, 'listBookStates')
  const save = vi.spyOn(away, 'saveBookState')
  home.ingest(home.seedPodcast('https://feeds.example.com/show.xml', show), [first])
  const auth = fakeAuth(owner, { device })
  const guestAuth = fakeAuth(guest, { device })
  const user = userEvent.setup()
  const launch = () => {
    const services = fakeIphoneServices({ auth, native, device, data: home, dataFor: id => id === original ? home : away })
    const { unmount } = render(<App services={services} />)
    return { unmount, services }
  }
  await auth.signIn(owner.email, owner.password)
  const before = launch()
  await openExampleShow(user)
  const row = within(screen.getByRole('list', { name: 'Episodes' })).getByRole('listitem')
  await startDownload({ user }, row)
  await user.click(within(row).getByRole('button', { name: first.title }))
  before.services.device.playbackLog.record('private owner playback')
  const tap = async (name: string) => user.click(await screen.findByRole('button', { name }))
  const logout = async (email: string) => {
    await tap('Settings')
    expect(await screen.findByText(email)).toBeVisible()
    await tap('Sign out')
    await screen.findByLabelText('Email')
  }
  const login = async (account: typeof owner) => {
    await user.type(screen.getByLabelText('Email'), account.email)
    await user.type(screen.getByLabelText('Password'), account.password)
    await tap('Sign in')
    await openLibrary(user)
  }
  await logout(owner.email)
  expect(native.audio.loaded).toBeNull()
  vi.spyOn(auth, 'signIn').mockImplementationOnce(guestAuth.signIn)
  await login(guest)
  await act(async () => native.downloads.finish(first.title))
  expect(screen.queryByText(show.title)).toBeNull()
  expect(screen.queryByRole('tab', { name: 'Audiobooks' })).toBeNull()
  await tap('Downloads')
  expect(await screen.findByText('Nothing is downloaded to this device.')).toBeVisible()
  await tap('Settings')
  expect(screen.queryByText(/Audiobookshelf/)).toBeNull()
  await tap('Copy playback log')
  expect(await navigator.clipboard.readText()).not.toContain('private owner playback')
  before.unmount()
  guestAuth.expireSession()
  device.goOffline()
  const offline = launch()
  await openLibrary(user)
  expect(screen.queryByRole('tab', { name: 'Audiobooks' })).toBeNull()
  await tap('Settings')
  expect(screen.queryByText(/Audiobookshelf/)).toBeNull()
  expect(await screen.findByText(guest.email)).toBeVisible()
  expect(books).not.toHaveBeenCalled()
  expect(save).not.toHaveBeenCalled()
  // Revalidating the same guest must preserve Settings without granting shelf access.
  await act(async () => device.goOnline())
  expect(await screen.findByText(guest.email)).toBeVisible()
  expect(screen.queryByText(/Audiobookshelf/)).toBeNull()
  await tap('Sign out')
  await screen.findByLabelText('Email')
  device.goOnline()
  await login(owner)
  expect(await screen.findByRole('tab', { name: 'Audiobooks' })).toBeVisible()
  await tap('Downloads')
  expect(await screen.findByText(first.title)).toBeVisible()
  expect(offline.services.device.playbackLog.lines().join()).toContain('private owner playback')
})

it('blocks replacement sign-in through a failed cleanup and retries it after restart', async () => {
  const native = new FakeNativeBridge()
  const device = new FakeDevice()
  const auth = fakeAuth(owner)
  await auth.signIn(owner.email, owner.password)
  const user = userEvent.setup()
  const open = native.openPage.bind(native)
  vi.spyOn(native, 'openPage').mockImplementationOnce(() => ({ ...open(), close: async () => { throw new Error('Full') } }))
  const first = render(<App services={fakeIphoneServices({ native, device, auth, data: fakeDataApi() })} />)
  await user.click(await screen.findByRole('button', { name: 'Settings' }))
  await user.click(await screen.findByRole('button', { name: 'Sign out' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t sign out')
  expect(screen.queryByLabelText('Email')).toBeNull()
  first.unmount()
  const next = native.endApp()
  const services = fakeIphoneServices({ native: next, device, auth, data: fakeDataApi() })
  expect(await services.pending()).toBe(original)
  render(<App services={services} />)
  expect(await screen.findByLabelText('Email')).toBeVisible()
  expect(await services.pending()).toBeUndefined()
})

it('rejects late work from an earlier generation even when the same listener comes back', async () => {
  const data = fakeDataApi()
  const phone = fakeIphoneServices({ auth: fakeAuth(owner), data })
  const listener = { id: original, email: owner.email }
  const earlier = await phone.open(listener, true)
  const showId = data.seedPodcast('https://feeds.example.com/show.xml', show)
  const [episode] = data.ingest(showId, [{ ...first, showNotes: 'Show notes' }])
  const observe = vi.fn()
  earlier.data.observePodcasts({ next: observe, error: vi.fn() })
  await Promise.resolve()
  observe.mockClear()
  let resume!: () => void
  const held = new Promise<void>(resolve => { resume = resolve })
  const notes = data.getShowNotes
  vi.spyOn(data, 'getShowNotes').mockImplementationOnce(async id => { await held; return notes(id) })
  const pending = earlier.data.getShowNotes(episode)
  const next = await phone.open(listener, true)
  earlier.device.storage.set('view', 'stale')
  data.seedPodcast('https://feeds.example.com/late.xml', { title: 'Late addition' })
  resume()
  await expect(pending).rejects.toThrow('Inactive library')
  await expect(earlier.data.saveEpisodeState(episode, showId, { played: true }, new Date().toISOString())).rejects.toThrow('Inactive library')
  expect(data.stateWrites()).toEqual([])
  expect(next.device.storage.get('view')).toBeNull()
  expect(observe).not.toHaveBeenCalled()
  phone.dispose()
})

// A failed entitlement query cannot be treated as either a successful upgrade or an empty guest library.
it('holds an offline first upgrade for online proof, then preserves the original offline shelf across relaunches', async () => {
  const device = new FakeDevice()
  const native = new FakeNativeBridge()
  const legacyOwner = vi.fn<() => Promise<boolean>>().mockRejectedValueOnce(new Error('Offline')).mockResolvedValue(true)
  const open = () => fakeIphoneServices({ device, auth: fakeAuth(owner), native, data: fakeDataApi(), legacyOwner })
  const listener = { id: original, email: owner.email }
  device.storage.set('copy:podcasts', JSON.stringify([show]))
  device.goOffline()
  await expect(open().open(listener, false)).rejects.toThrow('Unknown library')
  expect(legacyOwner).not.toHaveBeenCalled()
  device.goOnline()
  await expect(open().open(listener, true)).rejects.toThrow('Offline')
  expect(device.storage.get('copy:podcasts')).not.toBeNull()
  const online = open()
  await online.auth.signIn(owner.email, owner.password)
  const library = await online.open(listener, true)
  native.books.pages = [[{ id: 'wind', title: 'Windward', author: 'Alex Lake', duration: 3660,
    format: 'M4B', edition: 'Read by Robin Green', supported: true }]]
  await library.books.connect()
  online.dispose()
  device.goOffline()
  await fakeAuth(guest).signIn(guest.email, guest.password)
  await expect(open().open(listener, false)).rejects.toThrow('Unknown library')
  await fakeAuth(owner).signIn(owner.email, owner.password)
  const restored = await open().open(listener, false)
  expect((await restored.books.current()).books.map(book => book.title)).toEqual(['Windward'])
  expect(restored.device.storage.get('copy:podcasts')).toEqual(JSON.stringify([show]))
  expect(legacyOwner).toHaveBeenCalledTimes(2)
  await expect(restored.data.listBookStates()).rejects.toThrow('Inactive library')
})


it('refuses even direct guest reading and writing of book places with the same opaque ID', async () => {
  const data = fakeDataApi()
  const saved = { bookId: 'wind', position: 915, at: Date.now(), finished: false }
  await data.saveBookState(saved)
  const phone = fakeIphoneServices({ auth: fakeAuth(guest), data })
  const library = await phone.open({ id: invited, email: guest.email }, true)
  await expect(library.data.listBookStates()).rejects.toThrow('Books unavailable')
  await expect(library.data.saveBookState({ ...saved, position: 2000 })).rejects.toThrow('Books unavailable')
  expect(await data.listBookStates()).toEqual([saved])
  phone.dispose()
})

// An upgrade on a nearly full device must not need another copy of the whole library, even after a restart.
it('moves complete caches and pending work under a fixed quota across an interrupted upgrade', () => {
  const { storage, logText } = new FakeDevice()
  const list = JSON.stringify(Array.from({ length: 50 }, (_, id) => ({ ...first, id: String(id) })))
  const change = JSON.stringify({ changes: [{ episodeId: 'trail', podcastId: 'cedar', positionSeconds: 73 }], episodes: [] })
  const keys = ['coast', 'cedar', 'birch'].map(id => `copy:episodes:${id}`)
  for (const key of keys) storage.set(key, list)
  storage.set('unsynced', change)
  const write = storage.set.bind(storage)
  const limit = list.length * 3 + 1024
  let interrupt = true
  vi.spyOn(storage, 'set').mockImplementation((key, value) => {
    const size = storage.keys().filter(k => k !== key).reduce((n, k) => n + k.length + storage.get(k)!.length, 0)
    if (size + key.length + value.length > limit) throw new DOMException('Full', 'QuotaExceededError')
    if (interrupt && key === 'originalCopied' && value === original) throw new Error('Stopped')
    write(key, value)
  })
  expect(() => prepareLibrary(storage, original, true, logText)).toThrow('Stopped')
  interrupt = false
  prepareLibrary(storage, original, true, logText)
  const home = libraryStorage(storage, original)
  for (const key of keys) {
    expect(home.get(key)).toBe(list)
    expect(libraryStorage(storage, invited).get(key)).toBeNull()
  }
  expect(home.get('unsynced')).toBe(change)
  home.remove('unsynced')
  prepareLibrary(storage, original, true, logText)
  expect(home.get('unsynced')).toBeNull()
})

// A captive network can leave the browser online with no route to the entitlement service.
it('bounds an unreachable check for an already bound listener without accepting a denial or authorizing sync', async () => {
  const device = new FakeDevice()
  const native = new FakeNativeBridge()
  const auth = fakeAuth(owner)
  await auth.signIn(owner.email, owner.password)
  const legacyOwner = vi.fn<() => Promise<boolean>>().mockResolvedValueOnce(true)
    .mockImplementationOnce(() => new Promise(() => {})).mockRejectedValueOnce({ code: 'OFFLINE' }).mockResolvedValueOnce(false)
  const phone = fakeIphoneServices({ device, native, auth, data: fakeDataApi(), legacyOwner })
  const user = { id: original, email: owner.email }
  const initial = await phone.open(user, true)
  initial.device.storage.set('lastEpisode', 'trail')
  vi.useFakeTimers()
  try {
    const opening = phone.open(user, true)
    await vi.advanceTimersByTimeAsync(9000)
    const reopened = await opening
    expect(reopened.device.storage.get('lastEpisode')).toBe('trail')
    expect(reopened.verified).toBe(false)
    await expect(reopened.data.listBookStates()).rejects.toThrow('Inactive library')
    expect((await phone.open(user, true)).verified).toBe(false)
    await expect(phone.open(user, true)).rejects.toThrow()
  } finally {
    vi.useRealTimers()
    phone.dispose()
  }
})

// Legacy log duplication must not consume the last bytes required to commit the upgrade.
it('reserves space for the original mapping and readiness before copying a nonempty playback log', () => {
  const { storage, logText } = new FakeDevice()
  const log = JSON.stringify({ lines: [{ at: 1731441600000, text: 'loaded trail' }] })
  logText.write(log)
  const prefix = `library:${encodeURIComponent(original)}:`
  const quota = log.length + 'originalListener'.length + original.length + 'originalCopied'.length + original.length +
    prefix.length + 'ready'.length + 'original'.length
  const write = storage.set.bind(storage)
  vi.spyOn(storage, 'set').mockImplementation((key, value) => {
    const used = storage.keys().filter(k => k !== key).reduce((n, k) => n + k.length + storage.get(k)!.length, log.length)
    if (used + key.length + value.length > quota) throw new DOMException('Full', 'QuotaExceededError')
    write(key, value)
  })
  prepareLibrary(storage, original, true, logText)
  prepareLibrary(storage, original, true, logText)
  expect(libraryStorage(storage, original).get('ready')).toBe('original')
  expect(logText.read()).toBe(log)
  expect(libraryStorage(storage, invited).get('log')).toBeNull()
})
