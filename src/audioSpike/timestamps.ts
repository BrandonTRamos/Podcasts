import { BEAT_MS } from './report'

const PREFIX = 'tincan.audioSpike.'

/** A key holds ten minutes of lines, so that writing one never rewrites hours of them. */
const keyFor = (at: number) => `${PREFIX}${Math.floor(at / 600_000)}`

const keys = () =>
  Object.keys(localStorage)
    .filter((key) => key.startsWith(PREFIX))
    .sort()

/** Lines that could not be written since the last one that was. */
let notWritten = 0

function write(what: string) {
  const at = Date.now()
  const line = `${at} ${what} ${document.visibilityState}\n`
  const missed = notWritten ? `${at} ${notWritten}-not-written ${document.visibilityState}\n` : ''
  try {
    const key = keyFor(at)
    localStorage.setItem(key, (localStorage.getItem(key) ?? '') + missed + line)
    notWritten = 0
  } catch {
    notWritten++
  }
}

/**
 * Writes a timestamp every few seconds, for as long as iOS lets JavaScript
 * run, and when the page opens, hides or shows. It is JavaScript's own record,
 * in web storage: writing one calls no native code, which could wake or delay
 * it. Returns a function that stops.
 */
export function startTimestamps(): () => void {
  const changed = () => write('changed')
  write('launch')
  write('beat')
  const timer = setInterval(() => write('beat'), BEAT_MS)
  document.addEventListener('visibilitychange', changed)
  return () => {
    clearInterval(timer)
    document.removeEventListener('visibilitychange', changed)
  }
}

export const readTimestamps = (): string => keys().map((key) => localStorage.getItem(key) ?? '').join('')

export const clearTimestamps = (): void => keys().forEach((key) => localStorage.removeItem(key))
