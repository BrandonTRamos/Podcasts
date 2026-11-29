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
  /** With `launch`: the installed build's number. */
  build?: string
  /** With `check`: which check the owner started. */
  label?: string
  /** With `ended`: the item that played to its end. */
  ended?: string
  error?: string
  /** With `seek`: the place asked for. With `seeked`: whether the player says that it got there. */
  to?: number
  finished?: boolean
}

/** Asking for another place in the item, in seconds. */
export interface Jump {
  asked: number
  /** Null if the player never answered. */
  arrived: number | null
  failed: boolean
}

/** From one moment to another, in milliseconds since 1970. */
export interface Stretch {
  from: number
  to: number
}

export interface ItemStart {
  item: string
  startedAt: number
  /** Where in the item it started, in seconds. */
  position: number
  /** The item before it played to its end, and nothing asked for this one to start. */
  byItself: boolean
  app: string
  locked: boolean
  /** Milliseconds without sound since the item before it; null for the first. */
  silenceBefore: number | null
}

/** Whether the first sound came before the owner first locked the phone or left the app, while away, or after. */
export interface FirstStart {
  /** `away` is with the phone locked or the app in the background; `back` is on returning, or unlocking. */
  when: 'before' | 'away' | 'back' | 'never' | 'unclear'
  /** Why it is unclear; empty when it isn't. */
  why: string
}

export interface Speed {
  item: string
  asked: number
  /** How long it played at that speed. */
  seconds: number
  /** Seconds of audio the position moved for each second that passed. */
  measured: number
}

export interface Unlock {
  at: number
  /** Null if it was not locked again in this check. */
  lockedAgain: number | null
}

/** A time the app was in the background. */
interface TimeInBackground extends Stretch {
  /** How it ended: the app came back, the app stopped running, or the records of this check end. */
  end: 'back' | 'ended' | 'records end'
}

/** What JavaScript wrote in that time. */
export interface Background extends TimeInBackground {
  timestamps: number
  /** Milliseconds from going to the background to the last timestamp before the first break. */
  ranFor: number
  gaps: Stretch[]
  /** How many gaps ended with the same page running again before this time did. */
  pauses: number
  /** The last timestamp, if JavaScript did not run again before this time ended. */
  stoppedAt: number | null
  /** Milliseconds between most timestamps, if well over `BEAT_MS`: it ran slowly. */
  every: number | null
  /** How many times its page loaded again: JavaScript started afresh, and did not carry on. */
  pageLoads: number
  /** False if the app had been opened again, but not the test screen, which writes the timestamps. */
  screenOpen: boolean
}

/** From the last record of one run of the app to the first of the next. Nothing records who ended the first. */
export interface Relaunch extends Stretch {
  /** The last record about the player in the run that ended; null if there is none in this check. */
  player: { at: number; status: NonNullable<NativeRecord['status']> } | null
  /** The build it was opened again as, if known. */
  build: string | undefined
}

export interface PageLoad {
  at: number
  /** It is the first since the app was opened again. If not, iOS ended the page, or the owner opened it again. */
  relaunched: boolean
}

export interface Check {
  label: string
  from: number
  /** The build that ran it, if its launch is still in the records. */
  build: string | undefined
  /** From native records alone, as is everything here but `background`. */
  jumps: Jump[]
  items: ItemStart[]
  start: FirstStart
  /**
   * The longest the audio played with the phone locked; null if it never did.
   * It may hold silences of up to `TICK_MS`, each of them in `silences`.
   */
  longestLocked: Stretch | null
  /** Each time the phone was unlocked, the one that ends the check included. */
  unlocks: Unlock[]
  /** Every silence of over a second between its first sound and its last, pauses included. */
  silences: Stretch[]
  speeds: Speed[]
  /** Where native code should have been recording, as it was playing or trying to, and did not. */
  recordGaps: Stretch[]
  /** Each time the app was opened again. */
  relaunches: Relaunch[]
  /** Each time the test screen's page loaded after the check had started. */
  pageLoads: PageLoad[]
  /** Every record but the regular ones, in order. */
  events: NativeRecord[]
  /** Native records that can't be read. */
  unreadable: number
  background: Background[]
}

/** How often native code records what is playing (`QueuePlayer.swift` says the same). */
export const TICK_MS = 10_000
/** How often JavaScript writes a timestamp. */
export const BEAT_MS = 5_000

/** This many regular records or timestamps missed in a row, and half of one for lateness, is a gap. */
const GAP = 2.5
/** JavaScript's timestamps this far apart or less are not a gap. */
export const GAP_MS = GAP * BEAT_MS

/** A start this close to locking the phone or leaving the app can't be told from one on the other side of it. */
const LEAVING_MS = 1000
/** What happens this soon before the app is back may be iOS starting it again. */
const RETURNING_MS = 5000
/** Not starting in a shorter time away than this says little: it may still have been loading. */
const AWAY_MS = 30_000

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
  const builds = new Map<string, string | undefined>()
  for (const line of nativeText.split('\n').filter(Boolean)) {
    const record = parse(line)
    if (record?.what === 'launch') builds.set(record.run, record.build)
    if (record?.what === 'check') checks.push([])
    checks.at(-1)?.push(record)
  }
  const written = (what: string) =>
    javaScriptText
      .split('\n')
      .filter((line) => line.includes(` ${what} `))
      .map((line) => Number(line.split(' ')[0]))
  const beats = written('beat')
  const loads = written('launch')
  return checks.map((lines, i) => {
    const records = lines.filter((record) => record !== null)
    // Until its own queue is set, what plays is left from the check before.
    const own = records.slice(Math.max(0, records.findIndex((record) => record.what === 'queue')))
    const pairs = playingPairs(own)
    const played = pairs.filter(moved)
    const unlocks = phoneUnlocks(records)
    const relaunches = records.flatMap((_, i) => (otherRun(records, i) ? [{ ...relaunch(records, i), build: builds.get(records[i].run) }] : []))
    const next = checks[i + 1]?.[0]?.at ?? Infinity
    const ownLoads = loads.filter((at) => at >= records[0].at && at < next)
    return {
      label: records[0].label ?? '',
      from: records[0].at,
      build: builds.get(records[0].run),
      jumps: jumps(own),
      items: itemStarts(own, played),
      start: firstStart(records, own, pairs, played),
      longestLocked: longest(
        played.filter(({ from, to }) => from.locked && to.locked),
        unlocks,
      ),
      unlocks,
      silences: silences(own, played),
      speeds: speeds(pairs),
      recordGaps: recordGaps(own),
      relaunches,
      pageLoads: ownLoads.map((at, i) => ({
        at,
        relaunched: relaunches.some(({ to }) => to <= at && to > (ownLoads[i - 1] ?? 0)),
      })),
      events: records.filter((record) => record.what !== 'tick'),
      unreadable: lines.length - records.length,
      background: backgrounds(records).map((time) => {
        const opened = relaunches.findLast(({ to }) => to <= time.from)?.to
        const screenOpen = opened === undefined || ownLoads.some((at) => at >= opened && at < time.to)
        return { ...withTimestamps(time, beats, ownLoads), screenOpen }
      }),
    }
  })
}

/** The record is the first of another run of the app, whether or not it is of its launch. */
const otherRun = (records: NativeRecord[], i: number) => i > 0 && records[i].run !== records[i - 1].run

function relaunch(records: NativeRecord[], i: number): Omit<Relaunch, 'build'> {
  const last = records[i - 1]
  const player = records.slice(0, i).findLast((record) => record.run === last.run && record.status)
  return { from: last.at, to: records[i].at, player: player?.status ? { at: player.at, status: player.status } : null }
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

/**
 * The longest run of playing without a break, where a break is more than one
 * record's wait, the phone being unlocked, or another run of the app.
 */
function longest(played: Pair[], unlocks: Unlock[]): Stretch | null {
  let best: Stretch | null = null
  let current: Stretch | null = null
  let run = ''
  for (const { from, to } of played) {
    const unlockedSince = (since: number) => unlocks.some(({ at }) => at >= since && at <= to.at)
    if (unlockedSince(from.at)) continue
    if (current && from.run === run && from.at - current.to <= TICK_MS && !unlockedSince(current.to)) current.to = to.at
    else current = { from: from.at, to: to.at }
    run = from.run
    if (!best || current.to - current.from > best.to - best.from) best = current
  }
  return best
}

/** From iOS's reports, and from the player's records in case iOS missed one. */
function phoneUnlocks(records: NativeRecord[]): Unlock[] {
  const unlocks: Unlock[] = []
  let lockedAt: number | null = null
  for (const { at, what, locked } of records) {
    // iOS reports the lock just before it takes hold, so a record soon after can still say otherwise.
    if (what === 'unlocked' || (locked === false && lockedAt !== null && at - lockedAt >= TICK_MS)) {
      unlocks.push({ at, lockedAgain: null })
      lockedAt = null
    } else if ((what === 'locked' || locked) && lockedAt === null) {
      const last = unlocks.at(-1)
      if (last) last.lockedAgain ??= at
      lockedAt = at
    }
  }
  return unlocks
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
        position: next.from.position ?? 0,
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

/** Landing within half a minute is near enough for any check. */
function jumps(records: NativeRecord[]): Jump[] {
  return records.flatMap((record, i) => {
    if (record.what !== 'seek') return []
    const answer = records.slice(i + 1).find(({ what }) => what === 'seek' || what === 'seeked')
    const arrived = answer?.what === 'seeked' ? (answer.position ?? null) : null
    const asked = record.to ?? 0
    return [{ asked, arrived, failed: !answer?.finished || arrived === null || Math.abs(arrived - asked) > 30 }]
  })
}

/** The first time away, by when the app and the phone's lock changed. */
function firstTimeAway(records: NativeRecord[]) {
  // Locking makes the app inactive, then puts it in the background. iOS
  // reports the lock itself last, some seconds late. Anything else that makes
  // the app inactive, such as Control Center, ends with it active again.
  let inactive: number | null = null
  let gone: NativeRecord | null = null
  for (const record of records) {
    if (gone) {
      if (['foreground', 'active', 'unlocked'].includes(record.what)) return { inactive, gone, back: record.at }
    } else if (record.what === 'inactive') inactive ??= record.at
    else if (record.what === 'active') inactive = null
    else if (record.what === 'background' || record.what === 'locked') gone = record
  }
  return { inactive, gone, back: null }
}

/**
 * Goes by the times of the records, not by the `app` and `locked` in them:
 * those are from when a record was written, which can be after what it records.
 */
function firstStart(records: NativeRecord[], own: NativeRecord[], pairs: Pair[], played: Pair[]): FirstStart {
  const unclear = (why: string): FirstStart => ({ when: 'unclear', why })
  // Another run of the app has nothing of this one's to play.
  const { inactive, gone, back } = firstTimeAway(records.filter(({ run }) => run === records[0].run))
  const told = own.find((record) => record.what === 'play')
  // The player may have moved a little before it can be said to have played.
  const first = pairs.find((pair) => audioSeconds(pair) > 0)
  if (!told) return unclear('native code was not told to play')
  const until = played[0]?.from.at ?? back ?? Infinity
  const pressed = own.filter(({ what, at }) => (what === 'play' || what === 'pause') && at <= until)
  if (pressed.some((record) => record !== told)) return unclear('play or pause was pressed again first')

  const notStarted = (when: 'back' | 'never'): FirstStart => {
    if (!gone) return unclear('nothing played, but nothing says that the phone was locked')
    if (back === null) return unclear('nothing played, but nothing says that the app came back before it stopped running')
    if (told.at >= gone.at) return unclear('native code was told to play only once away')
    if (back - gone.at < AWAY_MS) return unclear('the phone was unlocked, or the app was back, too soon')
    return { when, why: '' }
  }
  if (!played.length) return first ? unclear('the player moved too little to tell') : notStarted('never')

  const whenAt = (at: number): FirstStart['when'] => {
    if (back !== null && at >= back) return 'back'
    if (gone && at >= gone.at + LEAVING_MS) return 'away'
    // With only a late report of the lock, nothing before it can be placed.
    const left = inactive ?? (gone?.what === 'locked' ? -Infinity : gone?.at)
    return left === undefined || at < left - LEAVING_MS ? 'before' : 'unclear'
  }
  const when = whenAt(played[0].from.at)
  if (when === 'unclear') return unclear('it started too close to the phone being locked or the app being left')
  if (first && whenAt(first.from.at) !== when) return unclear('the player moved a little before then, and not enough to tell')
  if (when === 'back') return notStarted('back')
  const playedAway = played
    .filter(({ to }) => back === null || to.at <= back)
    .reduce((total, { from, to }) => total + to.at - from.at, 0)
  if (when === 'away' && playedAway < RETURNING_MS) return unclear('it played for too little of the time away')
  return { when, why: '' }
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

/** Each time the app went to the background, until it came back, stopped running, or the records stop. */
function backgrounds(records: NativeRecord[]): TimeInBackground[] {
  const times: TimeInBackground[] = []
  let from: number | null = null
  records.forEach((record, i) => {
    const ended = otherRun(records, i)
    const back = record.what === 'foreground'
    if (from !== null && (ended || back || i === records.length - 1)) {
      times.push({ from, to: ended ? records[i - 1].at : record.at, end: ended ? 'ended' : back ? 'back' : 'records end' })
      from = null
    }
    if (record.what === 'background') from = record.at
  })
  return times
}

function withTimestamps(time: TimeInBackground, beats: number[], allLoads: number[]): Omit<Background, 'screenOpen'> {
  const { from, to, end } = time
  let during = beats.filter((at) => at >= from && at < to)
  let loads = allLoads.filter((at) => at >= from && at < to)
  const before = beats.findLast((at) => at < from) ?? from
  if (end === 'back') {
    // JavaScript can start again a moment before iOS says that the app is back.
    const returning = during.findIndex((at) => at > to - RETURNING_MS)
    if (returning >= 0 && during[returning] - (during[returning - 1] ?? before) > GAP_MS) {
      during = during.slice(0, returning)
      loads = loads.filter((at) => at <= to - RETURNING_MS)
    }
  }
  const beforeLoad = loads.length ? (beats.findLast((at) => at < loads[0]) ?? from) : to
  const gaps: Stretch[] = []
  let last = before
  for (const at of [...during, to]) {
    if (at - last > GAP_MS) gaps.push({ from: last, to: at })
    if (at < to) last = at
  }
  const usual = during.slice(1).map((at, i) => at - during[i]).sort((a, b) => a - b)
  const median = usual[Math.floor(usual.length / 2)] ?? 0
  const every = usual.length >= 3 && median >= 1.5 * BEAT_MS ? median : null
  return {
    ...time,
    timestamps: during.length,
    ranFor: Math.max(0, Math.min(gaps[0]?.from ?? to, beforeLoad) - from),
    gaps,
    pauses: gaps.filter((gap) => gap.to < to && !loads.some((at) => at > gap.from && at <= gap.to)).length,
    stoppedAt: to - last > GAP * (every ?? BEAT_MS) ? last : null,
    every,
    pageLoads: loads.length,
  }
}
