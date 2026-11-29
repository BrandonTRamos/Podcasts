import type { DataApi, PlaybackLog } from './services'

/** The longest a reason can be in a line. */
const REASON_LENGTH = 500

/** The fields in which errors, Amplify's among them, keep the error behind them. */
const BEHIND = ['underlyingError', 'originalError', 'cause'] as const

/** Addresses may hold a listener's own key, and the log is copied out to be read. */
export function withoutPrivate(text: string): string {
  return text
    .replace(/\b[a-z][a-z0-9+.-]*:\/\/\S+/gi, '[address]')
    .replace(/[^\s@"]+@[^\s@"]+\.[^\s@"]+/g, '[email]')
    .replace(/\b[\w-]{10,}\.[\w-]{10,}\.[\w-]{10,}/g, '[token]')
}

/** Each error's name and message, followed by the errors it lists or comes from. */
function reasons(reason: unknown, seen = new Set<unknown>()): string[] {
  if (typeof reason === 'string') return [reason]
  if (typeof reason !== 'object' || reason === null || seen.has(reason)) return []
  seen.add(reason)
  const error = reason as Record<string, unknown>
  const said = [error.name, error.errorType, error.message].filter(
    (part): part is string => typeof part === 'string' && part !== '' && part !== 'Error',
  )
  const listed = Array.isArray(error.errors) ? error.errors : []
  const behind = [...listed, ...BEHIND.map((field) => error[field])]
  return [...(said.length > 0 ? [said.join(': ')] : []), ...behind.flatMap((next) => reasons(next, seen))]
}

/** Records which call behind the latest episodes failed, and why, and whether the device said that it was online. */
export function recordLatestFailures(log: PlaybackLog): (call: string, reason: unknown) => void {
  return (call, reason) => {
    const why = withoutPrivate(reasons(reason).join(' < ') || 'no reason given').slice(0, REASON_LENGTH)
    log.record(`latest ${call} failed, ${navigator.onLine ? 'online' : 'offline'}: ${why}`)
  }
}

/**
 * The data API, recording each time that the backend first sends the latest
 * episodes. A list on screen doesn't show that it did: it may be the saved
 * copy (`localCopy.ts`), so this goes under that.
 */
export function recordLatestLoads(data: DataApi, log: PlaybackLog): DataApi {
  return {
    ...data,
    observeLatestEpisodes(observer) {
      let loaded = false
      return data.observeLatestEpisodes({
        next(episodes) {
          if (!loaded) log.record(`latest loaded from the backend: ${episodes.length} episodes`)
          loaded = true
          observer.next(episodes)
        },
        error: () => observer.error(),
      })
    },
  }
}
