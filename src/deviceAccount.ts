import { mergePending } from './listening'
import { storageKeys } from './playerSettings'
import { withLocalCopy } from './localCopy'
import type { DeviceStorage, Services } from './services'

/** The original unprefixed records stay intact until the verified migration. */
export function accountStorage(records: DeviceStorage, owner?: string): DeviceStorage {
  const prefix = `library:${encodeURIComponent(owner ?? '')}:`
  return {
    get: (key) => owner ? records.get(prefix + key) : null,
    set(key, value) {
      if (owner) records.set(prefix + key, value)
    },
    remove(key) {
      if (owner) records.remove(prefix + key)
    },
    keys: () => owner ? records.keys().filter((key) => key.startsWith(prefix)).map((key) => key.slice(prefix.length)) : [],
  }
}

/** Only after the authenticated API has confirmed the original listener. Copy before
 * removal so a failed write can be retried. A private preference always wins. */
export function adoptDeviceRecords(records: DeviceStorage, settings: Pick<DeviceStorage, 'get' | 'remove'>, owner: string) {
  const target = accountStorage(records, owner)
  for (const key of records.keys()) {
    if (!key.startsWith('copy:') && !['lastEpisode', 'view', 'theme', 'unsynced'].includes(key)) continue
    const value = records.get(key)
    if (value === null) continue
    const current = target.get(key)
    if (current === null) target.set(key, value)
    else if (key === 'unsynced') target.set(key, mergePending(value, current))
    records.remove(key)
  }
  for (const key of Object.values(storageKeys)) {
    const value = settings.get(key)
    if (value === null) continue
    if (target.get(key) === null) target.set(key, value)
    settings.remove(key)
  }
}

/** One mount, including a renewal, but never a second login. A late save cannot
 * drain its remaining changes into a new library or rewrite the old cache. */
export function openLibrary(services: Services) {
  let owner = services.listenerId()
  let connected = true
  // A locked keychain may reveal the first identity after this mount.
  // Once known, the identity is fixed until unmount.
  const active = () => {
    if (!connected) return false
    owner ??= services.listenerId()
    return !!owner && services.listenerId() === owner
  }
  const current = () => active() && services.canSync()
  const storage: DeviceStorage = {
    get: (key) => active() ? services.device.storage.get(key) : null,
    keys: () => active() ? services.device.storage.keys() : [],
    set(key, value) {
      if (active()) services.device.storage.set(key, value)
    },
    remove(key) {
      if (active()) services.device.storage.remove(key)
    },
  }
  const device = { ...services.device, storage }
  const data = withLocalCopy({
    ...services.data,
    async episodeArchive(podcastId) {
      if (!current()) throw new Error('Waiting for sign-in')
      const result = await services.data.episodeArchive(podcastId, sub => current() && sub === owner)
      if (!current()) throw new Error('Listening session ended')
      return result
    },
    async keepEpisode(podcastId, episodeId, options) {
      if (!current()) throw new Error('Waiting for sign-in')
      const result = await services.data.keepEpisode(podcastId, episodeId, {
        ifMissing: options?.ifMissing, stillSignedIn: sub => current() && sub === owner,
      })
      if (!current()) throw new Error('Listening session ended')
      return result
    },
    async saveSequence(sequence) {
      if (!current() || !device.isOnline()) throw new Error('Waiting for sign-in')
      const result = await services.data.saveSequence(sequence, sub => current() && sub === owner)
      if (!current()) throw new Error('Listening session ended')
      return result
    },
    async saveEpisodeState(episodeId, podcastId, change, at) {
      if (!current()) throw new Error('Waiting for sign-in')
      const result = await services.data.saveEpisodeState(episodeId, podcastId, change, at, current)
      if (!current()) throw new Error('Listening session ended')
      return result
    },
  }, device, current)
  return {
    device,
    data,
    connect() {
      connected = true
      return () => { connected = false }
    },
  }
}
