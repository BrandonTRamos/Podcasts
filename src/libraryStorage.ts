import type { TextStore } from './playbackLog'
import type { DeviceStorage } from './services'

export function libraryStorage(records: DeviceStorage, owner: string, current = () => true): DeviceStorage {
  if (!owner.trim()) throw new Error('Missing listener')
  const prefix = `library:${encodeURIComponent(owner)}:`
  return {
    get: key => current() ? records.get(prefix + key) : null,
    set(key, value) { if (current()) records.set(prefix + key, value) },
    remove(key) { if (current()) records.remove(prefix + key) },
    keys: () => current() ? records.keys().filter(k => k.startsWith(prefix)).map(k => k.slice(prefix.length)) : [],
  }
}

const claim = 'originalListener'
const copied = 'originalCopied'
const isLegacy = (key: string) => key.startsWith('copy:') || ['lastEpisode', 'view', 'unsynced'].includes(key)

function write(records: DeviceStorage, key: string, value: string) {
  records.set(key, value)
  if (records.get(key) !== value) throw new Error('Library not saved')
}

/** No readers or writers until every copy has been checked. Never overwrite newer work on a retry. */
export function migrateLibrary(records: DeviceStorage, owner: string, oldLog: TextStore) {
  const previous = records.get(claim)
  if (previous !== null && previous !== owner) throw new Error('Conflicting library')
  const library = libraryStorage(records, owner)
  const keys = records.keys().filter(isLegacy)
  if (records.get(copied) !== owner) {
    write(records, claim, owner)
    const copy = (key: string, value: string | null) => {
      if (value === null) throw new Error('Missing record')
      const existing = library.get(key)
      if (existing !== null && existing !== value) throw new Error('Conflicting record')
      if (existing === null) write(library, key, value)
    }
    for (const key of keys) copy(key, records.get(key))
    const log = oldLog.read()
    if (log !== null) copy('log', log)
    write(records, copied, owner)
  }
  // A later logout must not be undone by another upgrade.
  for (const key of keys) records.remove(key)
}

export function prepareLibrary(records: DeviceStorage, owner: string, original: boolean, oldLog: TextStore) {
  if (original) migrateLibrary(records, owner, oldLog)
  else if (records.get(claim) === owner) throw new Error('Conflicting library')
  const library = libraryStorage(records, owner)
  const ready = original ? 'original' : 'private'
  if (library.get('ready') !== ready) write(library, 'ready', ready)
}
