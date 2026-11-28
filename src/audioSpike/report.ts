/** A record that native code wrote. Only `at`, `run` and `what` are in every one. */
export interface NativeRecord {
  /** Milliseconds since 1970, by the phone's clock. */
  at: number
  /** Which run of the app wrote it. */
  run: string
  what: string
  /** The player's state then: in every record about the player. */
  status?: 'playing' | 'waiting' | 'paused'
  item?: string
  position?: number
  rate?: number
  app?: string
  locked?: boolean
  /** With `check`: which check the owner started. */
  label?: string
  /** With `ended`: the item that played to its end. */
  ended?: string
  error?: string
}

/** From one moment to another, in milliseconds since 1970. */
export interface Stretch {
  from: number
  to: number
}

export interface ItemStart {
  item: string
  startedAt: number
  /** The item before it played to its end, and nothing asked for this one to start. */
  byItself: boolean
  app: string
  locked: boolean
  /** Milliseconds without sound since the item before it; null for the first. */
  silenceBefore: number | null
}

export interface Speed {
  item: string
  asked: number
  /** How long it played at that speed. */
  seconds: number
  /** Seconds of audio the position moved for each second that passed. */
  measured: number
}

/** A time the app was in the background, and what JavaScript wrote then. */
export interface Background extends Stretch {
  timestamps: number
  /** Milliseconds from going to the background to the last timestamp before the first gap. */
  ranFor: number
  gaps: Stretch[]
}

export interface Check {
  label: string
  from: number
  /** From native records alone, as is everything here but `background`. */
  items: ItemStart[]
  /**
   * The longest the audio played with the phone locked; null if it never did.
   * It may hold silences of up to `TICK_MS`, each of them in `silences`.
   */
  longestLocked: Stretch | null
  /** Every silence of over a second between its first sound and its last, pauses included. */
  silences: Stretch[]
  speeds: Speed[]
  /** Where native code should have been recording, as it was playing or trying to, and did not. */
  recordGaps: Stretch[]
  /** Each time the app was opened again: from the last record before it. iOS or the owner had ended the app. */
  relaunches: Stretch[]
  /** Every record but the regular ones, in order. */
  events: NativeRecord[]
  /** Native records that can't be read. */
  unreadable: number
  background: Background[]
}

/** How often native code records what is playing (`AudioRecords.swift` says the same). */
export const TICK_MS = 10_000
/** How often JavaScript writes a timestamp. */
export const BEAT_MS = 5_000

/** This many regular records or timestamps missed in a row, and half of one for lateness, is a gap. */
const GAP = 2.5

/** Two records in a row of one item, the player saying at the first that it was playing. */
interface Pair {
  item: string
  from: NativeRecord
  /** Where `from` is among the check's records, from its queue being set. */
  index: number
  to: NativeRecord
}

/**
 * Sorts the native records and JavaScript's timestamps into the checks the
 * owner ran, oldest first. What played, and when, is worked out from the
 * native records alone.
 */
export function readChecks(nativeText: string, javaScriptText: string): Check[] {
  const checks: (NativeRecord | null)[][] = []
  for (const line of nativeText.split('\n').filter(Boolean)) {
    const record = parse(line)
    if (record?.what === 'check') checks.push([])
    checks.at(-1)?.push(record)
  }
  const beats = javaScriptText
    .split('\n')
    .filter((line) => line.includes(' beat '))
    .map((line) => Number(line.split(' ')[0]))
  return checks.map((lines) => {
    const records = lines.filter((record) => record !== null)
    // Until its own queue is set, what plays is left from the check before.
    const own = records.slice(Math.max(0, records.findIndex((record) => record.what === 'queue')))
    const pairs = playingPairs(own)
    const played = pairs.filter(moved)
    return {
      label: records[0].label ?? '',
      from: records[0].at,
      items: itemStarts(own, played),
      longestLocked: longest(played.filter(({ from, to }) => from.locked && to.locked)),
      silences: silences(own, played),
      speeds: speeds(pairs),
      recordGaps: recordGaps(own),
      relaunches: records.flatMap((record, i) =>
        record.what === 'launch' && i > 0 ? [{ from: records[i - 1].at, to: record.at }] : [],
      ),
      events: records.filter((record) => record.what !== 'tick'),
      unreadable: lines.length - records.length,
      background: backgrounds(records).map((stretch) => withTimestamps(stretch, beats)),
    }
  })
}

function parse(line: string): NativeRecord | null {
  try {
    return JSON.parse(line) as NativeRecord
  } catch {
    return null
  }
}

/** Leaves out jumps to another place: anything from asking for one to arriving. */
function playingPairs(records: NativeRecord[]): Pair[] {
  const pairs: Pair[] = []
  let from: NativeRecord | null = null
  let index = 0
  let seeking = false
  records.forEach((to, i) => {
    if (!to.status) return
    const item = from?.item
    if (from?.status === 'playing' && item && item === to.item && from.run === to.run && !seeking) {
      pairs.push({ item, from, index, to })
    }
    if (to.what === 'seek') seeking = true
    if (to.what === 'seeked' || to.what === 'queue') seeking = false
    from = to
    index = i
  })
  return pairs
}

const audioSeconds = ({ from, to }: Pair) => (to.position ?? 0) - (from.position ?? 0)

/** The position advanced, and by enough for the time that passed: at least half the speed asked for. */
function moved(pair: Pair): boolean {
  const expected = ((pair.to.at - pair.from.at) / 1000) * (pair.from.rate ?? 1)
  return audioSeconds(pair) > 0 && audioSeconds(pair) >= expected / 2 - 2
}

/** The longest run of playing without a break, where a break is more than one record's wait. */
function longest(played: Pair[]): Stretch | null {
  let best: Stretch | null = null
  let current: Stretch | null = null
  for (const { from, to } of played) {
    if (current && from.at - current.to <= TICK_MS) current.to = to.at
    else current = { from: from.at, to: to.at }
    if (!best || current.to - current.from > best.to - best.from) best = current
  }
  return best
}

function itemStarts(records: NativeRecord[], played: Pair[]): ItemStart[] {
  const starts: ItemStart[] = []
  let before: Pair | null = null
  for (const next of played) {
    if (before?.item !== next.item) {
      const since = before ? records.slice(before.index, next.index + 1) : []
      const ended = since.findLastIndex((record) => record.ended === before?.item)
      starts.push({
        item: next.item,
        startedAt: next.from.at,
        byItself: ended >= 0 && !since.slice(ended).some((record) => record.what === 'play' || record.what === 'queue'),
        app: next.from.app ?? '',
        locked: next.from.locked ?? false,
        silenceBefore: before ? next.from.at - soundEnded(records, before, next) : null,
      })
    }
    before = next
  }
  return starts
}

/**
 * When the sound stopped after a pair. The last regular record of an item
 * comes up to `TICK_MS` before it ends, so its end is when it stopped.
 */
function soundEnded(records: NativeRecord[], before: Pair, next: Pair): number {
  const ended = records.slice(before.index, next.index + 1).find((record) => record.ended === before.item)
  return ended && before.to.status === 'playing' && ended.at - before.to.at <= 1.5 * TICK_MS ? ended.at : before.to.at
}

function silences(records: NativeRecord[], played: Pair[]): Stretch[] {
  return played
    .slice(1)
    .map((next, i) => ({ from: soundEnded(records, played[i], next), to: next.from.at }))
    .filter(({ from, to }) => to - from > 1000)
}

function speeds(pairs: Pair[]): Speed[] {
  const totals = new Map<string, { item: string; asked: number; ms: number; audio: number }>()
  for (const pair of pairs) {
    const asked = pair.from.rate ?? 1
    const key = `${pair.item} ${asked}`
    const total = totals.get(key) ?? { item: pair.item, asked, ms: 0, audio: 0 }
    total.ms += pair.to.at - pair.from.at
    total.audio += audioSeconds(pair)
    totals.set(key, total)
  }
  return [...totals.values()]
    .filter(({ ms }) => ms > 0)
    .map(({ item, asked, ms, audio }) => ({
      item,
      asked,
      seconds: Math.round(ms / 1000),
      measured: Math.round((audio / (ms / 1000)) * 100) / 100,
    }))
}

function recordGaps(records: NativeRecord[]): Stretch[] {
  const gaps: Stretch[] = []
  let from: NativeRecord | null = null
  for (const to of records) {
    if (!to.status) continue
    if (from && from.run === to.run && from.status !== 'paused' && to.at - from.at > GAP * TICK_MS) {
      gaps.push({ from: from.at, to: to.at })
    }
    from = to
  }
  return gaps
}

/** Each time the app went to the background, until it came back, was ended, or the records stop. */
function backgrounds(records: NativeRecord[]): Stretch[] {
  const stretches: Stretch[] = []
  let from: number | null = null
  records.forEach((record, i) => {
    const ended = record.what === 'launch'
    if (from !== null && (ended || record.what === 'foreground' || i === records.length - 1)) {
      stretches.push({ from, to: ended ? records[i - 1].at : record.at })
      from = null
    }
    if (record.what === 'background') from = record.at
  })
  return stretches
}

function withTimestamps({ from, to }: Stretch, beats: number[]): Background {
  const during = beats.filter((at) => at >= from && at < to)
  const gaps: Stretch[] = []
  let last = beats.findLast((at) => at < from) ?? from
  for (const at of [...during, to]) {
    if (at - last > GAP * BEAT_MS) gaps.push({ from: last, to: at })
    last = at
  }
  return { from, to, timestamps: during.length, ranFor: Math.max(0, (gaps[0]?.from ?? to) - from), gaps }
}
