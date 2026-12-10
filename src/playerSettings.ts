import type { SkipSeconds } from './services'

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

const SPEED_KEY = 'tincan.playbackSpeed'

/** The speed last chosen on this device, or normal speed. */
export function storedSpeed(): number {
  try {
    const speed = Number(localStorage.getItem(SPEED_KEY))
    return Number.isFinite(speed) && speed > 0 ? toSpeedStep(speed) : 1
  } catch {
    return 1
  }
}

export function storeSpeed(speed: number) {
  try {
    localStorage.setItem(SPEED_KEY, String(speed))
  } catch {
    // Storage can be unavailable (private browsing); the speed then lasts until the app closes.
  }
}

const SKIP_KEY = 'tincan.skipSeconds'

export const isSkipSeconds = (seconds: unknown): seconds is number =>
  typeof seconds === 'number' && Number.isInteger(seconds) && seconds > 0

/** The skips last chosen on this device, or the defaults. */
export function storedSkip(): SkipSeconds {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(SKIP_KEY) ?? 'null')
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

export function storeSkip(skip: SkipSeconds) {
  try {
    localStorage.setItem(SKIP_KEY, JSON.stringify(skip))
  } catch {
    // As with the speed, the skips then last until the app closes.
  }
}

const VOICE_BOOST_KEY = 'tincan.voiceBoost'

/** Whether Voice Boost was last turned on on this device, defaulting to off. */
export function storedVoiceBoost(): boolean {
  try {
    return localStorage.getItem(VOICE_BOOST_KEY) === 'true'
  } catch {
    return false
  }
}

export function storeVoiceBoost(enabled: boolean) {
  try {
    localStorage.setItem(VOICE_BOOST_KEY, String(enabled))
  } catch {
    // Storage can be unavailable; the choice then lasts until the app closes.
  }
}

const SMART_SPEED_KEY = 'tincan.smartSpeed'

/** Whether Smart Speed was last turned on on this device, defaulting to off. */
export function storedSmartSpeed(): boolean {
  try {
    return localStorage.getItem(SMART_SPEED_KEY) === 'true'
  } catch {
    return false
  }
}

export function storeSmartSpeed(enabled: boolean) {
  try {
    localStorage.setItem(SMART_SPEED_KEY, String(enabled))
  } catch {
    // Storage can be unavailable; the choice then lasts until the app closes.
  }
}
