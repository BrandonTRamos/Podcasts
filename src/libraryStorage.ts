import type { TextStore } from './playbackLog'
import type { DeviceStorage } from './services'

export function libraryStorage(records: DeviceStorage, owner: string, current = () => true): DeviceStorage {
  if (!owner.trim()) throw new Error('Missing listener')
  const prefix = `library:${encodeURIComponent(owner)}:`
  // Large records which cannot coexist with a second copy stay in their original slot.
  // Only the verified, committed mapping makes that slot visible, including to logout.
  const mapped = () => records.get(claim) === owner && records.get(copied) === owner
  const physical = (key: string) => isLegacy(key) && mapped() && records.get(key) !== null ? key : prefix + key
  return {
    get(key) {
      const value = current() ? records.get(physical(key)) : null
      return key === 'ready' && value === 'reserved' ? null : value
    },
    set(key, value) { if (current()) records.set(physical(key), value) },
    remove(key) { if (current()) records.remove(physical(key)) },
    keys: () => current() ? records.keys().flatMap(k => k.startsWith(prefix) ? [k.slice(prefix.length)]
      : isLegacy(k) && mapped() ? [k] : []) : [],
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
  if (records.get(copied) === owner) return
  write(records, claim, owner)
  // Reserve the exact final sizes before any copy can consume the remaining quota.
  // Neither placeholder permits an offline opening or makes legacy records visible.
  write(records, `library:${encodeURIComponent(owner)}:ready`, 'reserved')
  write(records, copied, ' '.repeat(owner.length))
  const move = (key: string, value: string | null) => {
    if (value === null) throw new Error('Missing record')
    const existing = library.get(key)
    if (existing !== null && existing !== value) throw new Error('Conflicting record')
    try {
      if (existing === null) write(library, key, value)
    } catch (error) {
      if (!(error instanceof DOMException && error.name === 'QuotaExceededError')) throw error
      if ((key === 'log' ? oldLog.read() : records.get(key)) !== value) throw error
      return
    }
    if (key !== 'log') {
      records.remove(key)
      if (records.get(key) !== null) throw new Error('Library move incomplete')
    }
  }
  for (const key of records.keys().filter(isLegacy)) move(key, records.get(key))
  const log = oldLog.read()
  if (log !== null) move('log', log)
  write(records, copied, owner)
}

export function prepareLibrary(records: DeviceStorage, owner: string, original: boolean, oldLog: TextStore) {
  if (original) migrateLibrary(records, owner, oldLog)
  else if (records.get(claim) === owner) throw new Error('Conflicting library')
  const library = libraryStorage(records, owner)
  const ready = original ? 'original' : 'private'
  if (library.get('ready') !== ready) write(library, 'ready', ready)
}
