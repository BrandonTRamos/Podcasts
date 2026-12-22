import type { NativeLine, NativeLines, NativeLog } from './native/log'
import { LOG_LINES, stamp, type TextStore } from './playbackLog'
import type { PlaybackLog } from './services'

interface Line {
  /** When it happened, in milliseconds since 1970. */
  at: number
  text: string
  /** Native code wrote it. */
  native?: boolean
}

/** What is stored, as one value: were the number stored apart from the lines, one could be kept without the other. */
interface Kept {
  lines: Line[]
  /** The last of native code's lines taken, and which numbering that is from. */
  taken?: { log: string; number: number }
}

/**
 * The iPhone app's playback log: at most `LOG_LINES` lines, with native
 * code's lines among JavaScript's own. Those say `native`, and were stamped,
 * and their episode named, as they happened.
 *
 * Native code keeps each of its lines until it is told that the line is
 * stored here. If the page ends before it can say so, it is given the line
 * again, so it passes over those it has (`taken`).
 *
 * Every line is stored as it is recorded, as JavaScript can be stopped at any
 * moment.
 */
export function createIphoneLog(native: NativeLog, store: TextStore): PlaybackLog & { clear(keepPageLines?: boolean): Promise<void> } {
  let episodeId: string | null = null
  const kept = read(store)
  const previous = new Set(kept.lines)
  let generation = 0

  function add(more: Line[]) {
    kept.lines = inOrder([...kept.lines, ...more]).slice(-LOG_LINES)
  }

  /** Whether it could be. If not, the log lasts until the page ends. */
  function save(): boolean {
    try {
      store.write(JSON.stringify(kept))
      return true
    } catch {
      return false
    }
  }

  async function take({ log, lines }: NativeLines) {
    const last = lines.at(-1)
    if (!last) return
    const taken = kept.taken?.log === log ? kept.taken.number : 0
    add(lines.filter(({ number }) => number > taken).map(fromNative))
    kept.taken = { log, number: Math.max(taken, last.number) }
    if (save()) await native.stored({ log, through: last.number })
  }

  const takeNative = onceMoreIfAsked(async () => {
    const before = generation
    const pending = await native.read()
    if (generation === before) await take(pending)
  })
  native.onLines(takeNative)
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') takeNative()
  })
  takeNative()

  return {
    async clear(keepPageLines = false) {
      // Consume the native backlog as well, including lines from stopping the player.
      const { log, lines } = await native.read()
      generation++
      const last = lines.at(-1)
      if (last) kept.taken = { log, number: last.number }
      episodeId = null
      kept.lines = keepPageLines ? kept.lines.filter((line) => !line.native && !previous.has(line)) : []
      previous.clear()
      if (!save() && store.read()) throw new Error('Playback log not cleared')
      if (last) await native.stored({ log, through: last.number })
    },
    record(line) {
      add([{ at: Date.now(), text: `${line} ${about(episodeId)}` }])
      save()
    },
    loaded(id) {
      episodeId = id
    },
    lines: () => kept.lines.map(({ at, text }) => `${stamp(new Date(at))} ${text}`),
  }
}

const about = (episodeId: string | null | undefined) => `ep=${episodeId ?? 'none'}`

const fromNative = ({ at, text, episodeId }: NativeLine): Line => ({
  at,
  text: `native ${text} ${about(episodeId)}`,
  native: true,
})

/**
 * Native code's lines among JavaScript's own, by time. Each kind stays in the
 * order it was written, even if the phone's clock was put back meanwhile:
 * only where the two meet is then a guess.
 */
function inOrder(lines: Line[]): Line[] {
  const native = lines.filter((line) => line.native)
  const merged: Line[] = []
  let next = 0
  for (const line of lines) {
    if (line.native) continue
    while (next < native.length && native[next].at <= line.at) merged.push(native[next++])
    merged.push(line)
  }
  return merged.concat(native.slice(next))
}

/** What was stored, or nothing if it can't be used. */
function read(store: TextStore): Kept {
  try {
    const stored: unknown = JSON.parse(store.read() ?? '{}')
    if (Array.isArray(stored)) return { lines: stored.flatMap(fromBefore) }
    const { lines, taken } = stored as Partial<Kept>
    return {
      lines: Array.isArray(lines) ? lines.filter(isLine) : [],
      taken: typeof taken?.log === 'string' && Number.isFinite(taken.number) ? taken : undefined,
    }
  } catch {
    return { lines: [] }
  }
}

function isLine(line: Partial<Line> | null): line is Line {
  return typeof line?.text === 'string' && typeof line.at === 'number' && !Number.isNaN(new Date(line.at).getTime())
}

/**
 * Takes out what looks like an address, an email address or a token. It can
 * miss some, so it is only for lines that are already there: a new line must
 * never hold text that needs it.
 */
function withoutPrivate(text: string): string {
  return text
    .replace(/\b[a-z][a-z0-9+.-]*:\/\/\S+/gi, '[address]')
    .replace(/[^\s@"]+@[^\s@"]+\.[^\s@"]+/g, '[email]')
    .replace(/\b[\w-]{10,}\.[\w-]{10,}\.[\w-]{10,}/g, '[token]')
}

/**
 * A line from before the log had native code's, when the web app's log was
 * used and each line was one text. What those builds put in one was not
 * always checked for addresses, so it is now. A stamp has no year: it is the latest that
 * hasn't yet to come.
 */
function fromBefore(line: unknown): Line[] {
  if (typeof line !== 'string') return []
  const space = line.indexOf(' ')
  const inYear = (year: number) => Date.parse(`${year}-${line.slice(0, space)}Z`)
  const year = new Date().getUTCFullYear()
  const at = inYear(year) <= Date.now() ? inYear(year) : inYear(year - 1)
  return [{ at, text: withoutPrivate(line.slice(space + 1)) }].filter(isLine)
}

/** Returns what does this one at a time. Asked again meanwhile, it does it once more after. If it fails, that's all. */
function onceMoreIfAsked(act: () => Promise<void>): () => void {
  let running = false
  let again = false
  async function run() {
    running = true
    while (again) {
      again = false
      await act().catch(() => {})
    }
    running = false
  }
  return () => {
    again = true
    if (!running) void run()
  }
}
