import { formatClock } from '../format'
import { BEAT_MS, type Check, type NativeRecord, type Stretch } from './report'

const clock = (at: number) => new Date(at).toLocaleTimeString(undefined, { hourCycle: 'h23' })
const length = ({ from, to }: Stretch) => formatClock((to - from) / 1000)
const seconds = ({ from, to }: Stretch) => `${((to - from) / 1000).toFixed(1)} s`
const times = ({ from, to }: Stretch) => `${clock(from)} to ${clock(to)}`
const span = (stretch: Stretch) => `${times(stretch)} (${length(stretch)})`
const byLength = (a: Stretch, b: Stretch) => b.to - b.from - (a.to - a.from)

/** Gaps listed for each time in the background, longest first. The rest are in the copied timestamps. */
const GAPS_LISTED = 10

/** What a check showed, a fact a line. */
export function describeCheck(check: Check): string[] {
  const lines = [`Started ${new Date(check.from).toLocaleString(undefined, { hourCycle: 'h23' })}`]

  if (check.items.length === 0) lines.push('Nothing played')
  for (const { item, startedAt, byItself, app, locked, silenceBefore } of check.items) {
    const how = silenceBefore === null ? 'started' : byItself ? 'started BY ITSELF' : 'started, but NOT by itself,'
    const silence = silenceBefore === null ? '' : `, after ${(silenceBefore / 1000).toFixed(1)} s of silence`
    lines.push(`${item} ${how} at ${clock(startedAt)} (app ${app}, phone ${locked ? 'locked' : 'not locked'})${silence}`)
  }
  lines.push(
    check.longestLocked
      ? `Longest playback with the phone locked: ${length(check.longestLocked)} (${times(check.longestLocked)})`
      : 'Longest playback with the phone locked: none',
  )
  for (const silence of check.silences) lines.push(`Silence or pause: ${seconds(silence)} (${times(silence)})`)
  for (const { item, asked, seconds, measured } of check.speeds) {
    lines.push(`${item} at ${asked}x: measured ${measured}x over ${seconds} s`)
  }
  for (const gap of check.recordGaps) lines.push(`No native records while it should have played: ${span(gap)}`)
  for (const { from, to } of check.relaunches) {
    lines.push(`The app had ENDED. Last record ${clock(from)}, opened again ${clock(to)}`)
  }

  for (const background of check.background) {
    const { timestamps, ranFor, gaps, from, to } = background
    const expected = Math.round((to - from) / BEAT_MS)
    lines.push(
      `In the background ${span(background)}: JavaScript ran for ${gaps.length ? `${formatClock(ranFor / 1000)}, then stopped` : 'all of it'}. ` +
        `${timestamps} timestamps of about ${expected}. Gaps: ${gaps.length}`,
    )
    for (const gap of gaps.toSorted(byLength).slice(0, GAPS_LISTED)) lines.push(`JavaScript gap: ${span(gap)}`)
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
