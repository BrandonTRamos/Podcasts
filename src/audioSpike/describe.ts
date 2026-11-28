import { formatClock } from '../format'
import { type Background, BEAT_MS, type Check, GAP_MS, type NativeRecord, type Stretch } from './report'

const clock = (at: number) => new Date(at).toLocaleTimeString(undefined, { hourCycle: 'h23' })
const length = ({ from, to }: Stretch) => formatClock((to - from) / 1000)
const seconds = ({ from, to }: Stretch) => `${((to - from) / 1000).toFixed(1)} s`
const times = ({ from, to }: Stretch) => `${clock(from)} to ${clock(to)}`
const span = (stretch: Stretch) => `${times(stretch)} (${length(stretch)})`
const byLength = (a: Stretch, b: Stretch) => b.to - b.from - (a.to - a.from)

/** Gaps listed for each time in the background, longest first. The rest are in the copied timestamps. */
const GAPS_LISTED = 10

const counted = (count: number, what: string) => `${count} ${what}${count === 1 ? '' : 's'}`

const PLAYER = { playing: 'was playing', waiting: 'was waiting to play', paused: 'was paused' }

const BACKGROUND_END = {
  back: 'until the app came back',
  ended: 'until the app’s last record before it was opened again',
  'records end': 'until this check’s records end',
}

/** How JavaScript ran in a time in the background. */
function describeRunning({ end, timestamps, gaps, ranFor, pauses, stoppedAt, every, pageLoads }: Background): string {
  if (timestamps === 0) return gaps.length ? 'JavaScript did NOT run' : 'too short to say whether JavaScript ran'
  const stopped = stoppedAt === null ? [] : [`STOPPED: it last ran at ${clock(stoppedAt)}`]
  const loaded = pageLoads ? [`its PAGE LOADED AGAIN (${counted(pageLoads, 'time')})`] : []
  if (every !== null) {
    const slowly = `JavaScript ran SLOWLY or in short bursts, mostly with a timestamp every ${formatClock(every / 1000)}`
    return [slowly, ...loaded, ...stopped].join(', then ')
  }
  const paused = pauses ? [`PAUSED AND RESUMED (${counted(pauses, 'time')})`] : []
  const breaks = [...paused, ...loaded, ...stopped]
  if (!breaks.length) return end === 'back' ? 'JavaScript ran THROUGHOUT' : 'JavaScript ran without a break up to there'
  return [`JavaScript ran for ${formatClock(ranFor / 1000)} without a break`, ...breaks].join(', then ')
}

const FIRST_START = {
  before: 'BEFORE the phone was locked or the app was left',
  away: 'WHILE AWAY (the phone locked, or the app in the background)',
  back: 'ONLY ON RETURNING to the app, or unlocking the phone',
  never: 'NEVER',
  unclear: 'UNCLEAR',
}

/** What a check showed, a fact a line. */
export function describeCheck(check: Check): string[] {
  const lines = [`Started ${new Date(check.from).toLocaleString(undefined, { hourCycle: 'h23' })}, on build ${check.build ?? 'unknown'}`]

  for (const { asked, arrived, failed } of check.jumps) {
    const got = arrived === null ? 'the player did not answer' : `got to ${formatClock(arrived)}`
    lines.push(`Moving to ${formatClock(asked)}${failed ? ' FAILED' : ''}: ${got}`)
  }
  const { when, why } = check.start
  lines.push(`First sound: ${FIRST_START[when]}${why && `: ${why}`}`)
  if (check.items.length === 0) lines.push('Nothing played')
  for (const { item, startedAt, position, byItself, app, locked, silenceBefore } of check.items) {
    const at = `at ${clock(startedAt)}`
    if (silenceBefore === null) {
      // When that was is in "First sound", which goes by more than the state written with the record.
      lines.push(`${item} started ${at}, at ${formatClock(position)} in it`)
    } else {
      const how = byItself ? 'started BY ITSELF' : 'started, but NOT by itself,'
      const state = `(app ${app}, phone ${locked ? 'locked' : 'not locked'})`
      lines.push(`${item} ${how} ${at} ${state}, after ${(silenceBefore / 1000).toFixed(1)} s of silence`)
    }
  }
  lines.push(
    check.longestLocked
      ? `Longest playback with the phone locked: ${length(check.longestLocked)} (${times(check.longestLocked)})`
      : 'Longest playback with the phone locked: none',
  )
  for (const { at, lockedAgain } of check.unlocks) {
    lines.push(`The phone was UNLOCKED at ${clock(at)}, and ${lockedAgain === null ? 'not locked again' : `locked again at ${clock(lockedAgain)}`}`)
  }
  for (const silence of check.silences) lines.push(`Silence or pause: ${seconds(silence)} (${times(silence)})`)
  for (const { item, asked, seconds, measured } of check.speeds) {
    lines.push(`${item} at ${asked}x: measured ${measured}x over ${seconds} s`)
  }
  for (const gap of check.recordGaps) lines.push(`No native records while it should have played: ${span(gap)}`)
  for (const { from, to, player, build } of check.relaunches) {
    const last = player
      ? `At the player’s last record (${clock(player.at)}) it ${PLAYER[player.status]}`
      : 'There is no record of the player in this check before then'
    lines.push(
      `The app STOPPED RUNNING: last record ${clock(from)}, opened again ${clock(to)} (build ${build ?? 'unknown'}). ${last}. ` +
        'The records can’t tell whether iOS or you ended it',
    )
  }

  for (const { at, relaunched } of check.pageLoads) {
    const why = relaunched
      ? 'it was opened after the app was opened again'
      : 'the app had not started again just before, so iOS may have ended the page, or you opened it again'
    lines.push(`The page LOADED AGAIN at ${clock(at)}: ${why}`)
  }

  for (const background of check.background) {
    const { timestamps, gaps, from, to } = background
    if (!background.screenOpen) {
      lines.push(`In the background ${span(background)}: the test screen was not open, so this says nothing about JavaScript`)
      continue
    }
    const expected = Math.round((to - from) / BEAT_MS)
    const inAll = gaps.reduce((total, gap) => total + gap.to - gap.from, 0)
    const listed = gaps.toSorted(byLength).slice(0, GAPS_LISTED)
    lines.push(
      `In the background ${span(background)}, ${BACKGROUND_END[background.end]}: ${describeRunning(background)}. ` +
        `${timestamps} timestamps of about ${expected}. ` +
        (gaps.length
          ? `${counted(gaps.length, 'gap')} of over ${GAP_MS / 1000} s: ${formatClock(inAll / 1000)} in all, the longest ${length(listed[0])}`
          : 'No gaps'),
    )
    for (const gap of listed) lines.push(`JavaScript gap: ${span(gap)}`)
    if (gaps.length > listed.length) {
      lines.push(`JavaScript gaps left out of this list, none longer than those: ${gaps.length - listed.length}`)
    }
  }

  const errors = check.events.filter(({ error }) => error)
  lines.push(`Errors: ${errors.length}`)
  for (const { at, what, error } of errors) lines.push(`${clock(at)} ${what}: ${error}`)
  if (check.unreadable) lines.push(`Native records that can’t be read: ${check.unreadable}`)
  return lines
}

/** One record on one line: its time, what it was, and everything else in it. */
export function describeRecord({ at, what, run: _run, ...details }: NativeRecord): string {
  const rest = Object.entries(details).map(([key, value]) => `${key}=${typeof value === 'string' ? value : JSON.stringify(value)}`)
  return [clock(at), what, ...rest].join(' ')
}
