import { expect, it, vi } from 'vitest'
import { openLibrary } from './deviceAccount'
import { createListeningStore } from './listening'
import { fakeAuth, fakeDataApi, FakeDevice, fakeIphoneServices } from './test/fakes'
import { first, owner, second, show } from './test/shows'

it('keeps changes to different fields when the network delivers later writes first', async () => {
  const data = fakeDataApi()
  const podcast = data.seedPodcast('https://example.org/feed', show)
  const [one, two] = data.ingest(podcast, [first, second])
  const save = vi.spyOn(data, 'saveEpisodeState')
  const store = createListeningStore(data, new FakeDevice().storage)

  // The backend rejects older changes to the whole episode (ADR 1). Hold
  // delivery so a newer queue edit could get there before the saved place.
  data.holdSaves()
  store.update(one, podcast, { positionSeconds: 71 }, '2026-12-01T12:00:00Z')
  store.update(one, podcast, { queueOrder: 3 }, '2026-12-01T12:00:01Z')
  store.update(two, podcast, { played: true }, '2026-12-01T12:00:02Z')
  store.sendUnsynced()
  expect(store.get(one)).toMatchObject({ positionSeconds: 71, queueOrder: 3 })
  expect(save.mock.calls.map(([id]) => id)).toEqual([one, two])

  data.releaseSaves({ newestFirst: true })
  await Promise.all([store.whenSaved(one), store.whenSaved(two)])
  expect(data.savedState(one)).toMatchObject({ positionSeconds: 71, queueOrder: 3 })
  expect(data.savedState(two)).toMatchObject({ played: true })
  expect(save.mock.calls.map(([id]) => id)).toEqual([one, two, one])
})

it('makes an old library’s storage inert when the page that owned it unmounts', async () => {
  const device = new FakeDevice()
  const services = fakeIphoneServices({ auth: fakeAuth(owner), data: fakeDataApi(), device })
  await services.auth.signIn(owner.email, owner.password)
  await services.prepareAccount()
  const old = openLibrary(services)
  const disconnect = old.connect()
  old.device.storage.set('theme', 'dark')
  expect(device.library(owner).get('theme')).toBe('dark')
  disconnect()

  // A late callback can run even after a new page for the same listener opens.
  const fresh = openLibrary(services)
  fresh.device.storage.set('theme', 'light')
  old.device.storage.set('theme', 'dark')
  expect(fresh.device.storage.get('theme')).toBe('light')
  old.device.storage.remove('theme')
  expect(fresh.device.storage.get('theme')).toBe('light')
  expect(old.device.storage.get('theme')).toBeNull()
  expect(old.device.storage.keys()).toEqual([])
})
