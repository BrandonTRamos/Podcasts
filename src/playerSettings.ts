import type { DeviceStorage, SkipSeconds } from './services'

// What the player goes by: how soon it saves and shows things, and
// the speed and skips, as chosen on this device.

/** While playing, the position is saved no more often than this. Each save is a write to the backend. */
export const SAVE_INTERVAL_MS = 60_000
/**
 * A file that had played since it was loaded, played on, shows as loading
 * only once it has not moved for this long. It usually moves at once, and a
 * flash of loading then would only be noise.
 */
export const PLAY_ON_GRACE_MS = 1_000
/** How far each skip moves until the listener picks otherwise. */
export const DEFAULT_SKIP: SkipSeconds = { back: 15, forward: 30 }
/** The amounts a skip can be set to, in seconds. */
export const SKIP_CHOICES = [5, 10, 15, 30, 45, 60, 90] as const

/** The range of playback speeds the listener can slide between; 1 is normal speed. */
export const MIN_SPEED = 0.5
export const MAX_SPEED = 3
/** Speeds move in steps of 0.05. */
export const SPEED_STEP = 0.05
const STEPS_PER_UNIT = 20

/** The nearest speed on the slider's steps, within its range. Dividing a whole number of steps keeps 1.15 from becoming 1.1500000000000001. */
export function toSpeedStep(speed: number): number {
  const snapped = Math.round(speed * STEPS_PER_UNIT) / STEPS_PER_UNIT
  return Math.min(MAX_SPEED, Math.max(MIN_SPEED, snapped))
}

export const storageKeys = {
  speed: 'tincan.playbackSpeed',
  bookSpeed: 'tincan.bookSpeed',
  skip: 'tincan.skipSeconds',
  voiceBoost: 'tincan.voiceBoost',
  smartSpeed: 'tincan.smartSpeed',
}

function read(storage: DeviceStorage, key: keyof typeof storageKeys) {
  try {
    return storage.get(storageKeys[key])
  } catch {
    return null
  }
}

export const isSkipSeconds = (seconds: unknown): seconds is number =>
  typeof seconds === 'number' && Number.isInteger(seconds) && seconds > 0

/** The skips last chosen on this device, or the defaults. */
function parseSkip(value: string): SkipSeconds {
  try {
    const stored: unknown = JSON.parse(value)
    if (typeof stored !== 'object' || stored === null) return DEFAULT_SKIP
    const { back, forward } = stored as Record<string, unknown>
    return {
      back: isSkipSeconds(back) ? back : DEFAULT_SKIP.back,
      forward: isSkipSeconds(forward) ? forward : DEFAULT_SKIP.forward,
    }
  } catch {
    return DEFAULT_SKIP
  }
}

export function storedSpeed(storage: DeviceStorage, key: 'speed' | 'bookSpeed') {
  const speed = Number(read(storage, key))
  return Number.isFinite(speed) && speed > 0 ? toSpeedStep(speed) : 1
}

// Older versions kept skips inside the library that sign-out removes.
// Never let a returning account override a newer choice on this phone.
export function migrateSkip(library: DeviceStorage, device: DeviceStorage) {
  const saved = read(device, 'skip')
  if (saved !== null) return parseSkip(saved)
  const previous = read(library, 'skip')
  if (previous === null) return DEFAULT_SKIP
  const skip = parseSkip(previous)
  storeSetting(device, 'skip', skip)
  return skip
}

export function storedSettings(storage: DeviceStorage, skipStorage: DeviceStorage) {
  return {
    speed: storedSpeed(storage, 'speed'),
    skip: migrateSkip(storage, skipStorage),
    voiceBoost: read(storage, 'voiceBoost') === 'true',
    smartSpeed: read(storage, 'smartSpeed') === 'true',
  }
}

export function storeSetting<K extends keyof typeof storageKeys>(storage: DeviceStorage, key: K, value: (ReturnType<typeof storedSettings> & { bookSpeed: number })[K]) {
  try {
    storage.set(storageKeys[key], JSON.stringify(value))
  } catch {
    // The choice lasts until the app closes if storage is unavailable.
  }
}
