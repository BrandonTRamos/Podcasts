import { describe, expect, it } from 'vitest'
import { readChecks } from './report'

const START = Date.parse('2026-12-01T17:00:00Z')
const s = (seconds: number) => START + seconds * 1000

/** A native record, as native code writes it: a JSON object on a line of its own. */
const line = (seconds: number, what: string, details: object = {}) =>
  `${JSON.stringify({ at: s(seconds), run: 'r1', what, ...details })}\n`

const locked = { app: 'background', locked: true }

/** Records every ten seconds of one item playing, from one second to another. */
function playing(
  from: number,
  to: number,
  item: string,
  position: number,
  { rate = 1, moves, ...state }: { rate?: number; moves?: number; app?: string; locked?: boolean } = {},
) {
  let text = ''
  for (let at = from; at <= to; at += 10) {
    text += line(at, 'tick', { item, position: position + (at - from) * (moves ?? rate), rate, status: 'playing', ...locked, ...state })
  }
  return text
}

/** JavaScript's timestamps, every five seconds from one second to another. */
function beats(from: number, to: number) {
  let text = ''
  for (let at = from; at <= to; at += 5) text += `${s(at)} beat hidden\n`
  return text
}

/** A locked hour: half an hour of the first item, then, by itself, half an hour and more of the second. */
const lockedHour =
  line(0, 'check', { label: 'An hour locked' }) +
  line(0, 'queue', { items: ['a', 'b'] }) +
  line(1, 'play', { by: 'app', item: 'a', position: 1800, status: 'paused', rate: 0 }) +
  line(2, 'status', { item: 'a', position: 1800, status: 'playing', rate: 1, app: 'active', locked: false }) +
  line(10, 'background', {}) +
  line(20, 'locked', {}) +
  playing(20, 1800, 'a', 1818) +
  line(1802, 'ended', { ended: 'a', item: 'a', position: 3600, status: 'playing', rate: 1, ...locked }) +
  line(1802, 'item', { from: 'a', item: 'b', position: 0, status: 'waiting', rate: 1, ...locked }) +
  line(1803, 'status', { item: 'b', position: 0, status: 'playing', rate: 1, ...locked }) +
  playing(1813, 3803, 'b', 10) +
  line(3810, 'unlocked', {}) +
  line(3811, 'foreground', {})

describe('the native records of a check', () => {
  it('show each item playing in turn, and that the second started by itself with the phone locked', () => {
    const [check] = readChecks(lockedHour, '')

    expect(check.label).toBe('An hour locked')
    expect(check.items).toEqual([
      { item: 'a', startedAt: s(2), byItself: false, app: 'active', locked: false, silenceBefore: null },
      { item: 'b', startedAt: s(1803), byItself: true, app: 'background', locked: true, silenceBefore: 1000 },
    ])
  })

  it('do not call an item started by itself when play was pressed to start it', () => {
    const [check] = readChecks(
      line(0, 'check', { label: 'An hour locked' }) +
        playing(0, 60, 'a', 0) +
        line(62, 'ended', { ended: 'a', item: 'b', position: 0, status: 'waiting', rate: 1 }) +
        line(90, 'play', { by: 'remote', item: 'b', position: 0, status: 'waiting', rate: 1 }) +
        playing(91, 121, 'b', 0),
      '',
    )

    expect(check.items.map(({ item, byItself, silenceBefore }) => ({ item, byItself, silenceBefore }))).toEqual([
      { item: 'a', byItself: false, silenceBefore: null },
      { item: 'b', byItself: false, silenceBefore: 29_000 },
    ])
  })

  it('show the longest playback with the phone locked, across the start of the second item', () => {
    const [check] = readChecks(lockedHour, '')

    expect(check.longestLocked).toEqual({ from: s(20), to: s(3803) })
  })

  it('do not count time when the player said it was playing and went nowhere', () => {
    const stuck = playing(70, 600, 'a', 60, { moves: 0 })
    const [check] = readChecks(line(0, 'check', { label: 'An hour locked' }) + playing(0, 60, 'a', 0) + stuck, '')

    expect(check.longestLocked).toEqual({ from: s(0), to: s(60) })
  })

  it('count playback across records that were missed, when the position shows it carried on', () => {
    const [check] = readChecks(
      line(0, 'check', { label: 'An hour locked' }) + playing(0, 60, 'a', 0) + playing(300, 360, 'a', 300),
      '',
    )

    expect(check.longestLocked).toEqual({ from: s(0), to: s(360) })
    expect(check.recordGaps).toEqual([{ from: s(60), to: s(300) }])
  })

  it('list each silence of over a second between its first sound and its last, short ones too', () => {
    const paused = { item: 'a', position: 60, rate: 0, status: 'paused', ...locked }
    const [check] = readChecks(
      line(0, 'check', { label: 'An hour locked' }) +
        playing(0, 60, 'a', 0) +
        line(60, 'status', paused) +
        playing(65, 125, 'a', 60) +
        line(125, 'status', { ...paused, position: 120 }),
      '',
    )

    expect(check.silences).toEqual([{ from: s(60), to: s(65) }])
    expect(check.longestLocked).toEqual({ from: s(0), to: s(125) })
  })

  it('count the first item as playing until it ended, not until the last regular record before that', () => {
    const [check] = readChecks(
      line(0, 'check', { label: 'An hour locked' }) +
        playing(0, 60, 'a', 0) +
        line(68, 'ended', { ended: 'a', item: 'b', position: 0, rate: 1, status: 'playing', ...locked }) +
        playing(68.5, 128.5, 'b', 0),
      '',
    )

    expect(check.silences).toEqual([])
    expect(check.items[1].silenceBefore).toBe(500)
  })

  it('have no longest locked playback when the phone was never locked', () => {
    const [check] = readChecks(
      line(0, 'check', { label: 'Stored file' }) + playing(0, 60, 'a', 0, { app: 'active', locked: false }),
      '',
    )

    expect(check.longestLocked).toBeNull()
  })

  it('show a silence in the records while playing, when the position had not moved on', () => {
    const [check] = readChecks(
      line(0, 'check', { label: 'An hour locked' }) + playing(0, 60, 'a', 0) + playing(300, 360, 'a', 61),
      '',
    )

    expect(check.longestLocked).toEqual({ from: s(0), to: s(60) })
    expect(check.recordGaps).toEqual([{ from: s(60), to: s(300) }])
  })

  it('measure the speed from how far the position moved, not from what the player said', () => {
    const [check] = readChecks(
      line(0, 'check', { label: 'Stored file' }) +
        playing(0, 60, 'stored', 0, { rate: 3 }) +
        line(60, 'speed', { item: 'stored', position: 180, rate: 0.5, status: 'playing' }) +
        playing(70, 120, 'stored', 190, { rate: 0.5, moves: 1 }),
      '',
    )

    expect(check.speeds).toEqual([
      { item: 'stored', asked: 3, seconds: 60, measured: 3 },
      { item: 'stored', asked: 0.5, seconds: 60, measured: 1 },
    ])
  })

  it('leave a jump to another place out of the measured speed and the locked playback', () => {
    const [check] = readChecks(
      line(0, 'check', { label: 'An hour locked' }) +
        playing(0, 60, 'a', 0) +
        line(61, 'seek', { to: 1800, item: 'a', position: 61, rate: 1, status: 'playing', ...locked }) +
        line(63, 'status', { item: 'a', position: 1800, rate: 1, status: 'playing', ...locked }) +
        line(63, 'seeked', { item: 'a', position: 1800, rate: 1, status: 'playing', ...locked }) +
        playing(73, 133, 'a', 1810),
      '',
    )

    expect(check.speeds).toEqual([{ item: 'a', asked: 1, seconds: 131, measured: 1 }])
  })

  it('say when the app was opened again during the check, and by what the last run had last recorded', () => {
    const [check] = readChecks(
      line(0, 'check', { label: 'An hour locked' }) +
        playing(0, 60, 'a', 0) +
        '\n' +
        line(900, 'launch').replace('r1', 'r2') +
        line(905, 'foreground').replace('r1', 'r2'),
      '',
    )

    expect(check.relaunches).toEqual([{ from: s(60), to: s(900) }])
    expect(check.recordGaps).toEqual([])
  })

  it('keep every event but the regular ones, in order', () => {
    const [check] = readChecks(lockedHour + line(3820, 'failed', { error: 'No route to host' }), '')

    expect(check.events.map(({ what }) => what)).toEqual([
      ...['check', 'queue', 'play', 'status', 'background', 'locked', 'ended', 'item', 'status'],
      ...['unlocked', 'foreground', 'failed'],
    ])
  })

  it('count records that cannot be read, such as one cut short, and read the rest', () => {
    const [check] = readChecks(line(0, 'check', { label: 'First' }) + '{"at":17\n' + playing(0, 60, 'a', 0), '')

    expect(check.unreadable).toBe(1)
    expect(check.items).toHaveLength(1)
  })

  it('leave out what was still playing from the check before', () => {
    const [, check] = readChecks(
      line(0, 'check', { label: 'First' }) +
        playing(0, 60, 'second', 0) +
        line(61, 'check', { label: 'Stored file' }) +
        line(61, 'speed', { item: 'second', position: 61, rate: 3, status: 'playing' }) +
        line(61.5, 'rate', { item: 'second', position: 62.5, rate: 3, status: 'playing' }) +
        line(62, 'queue', { items: ['stored'], item: 'stored', position: 0, rate: 0, status: 'paused' }) +
        playing(63, 123, 'stored', 0, { rate: 3 }),
      '',
    )

    expect(check.items.map(({ item, silenceBefore }) => [item, silenceBefore])).toEqual([['stored', null]])
    expect(check.speeds.map(({ item }) => item)).toEqual(['stored'])
    expect(check.silences).toEqual([])
    expect(check.events.map(({ what }) => what)).toEqual(['check', 'speed', 'rate', 'queue'])
  })

  it('are kept apart by check', () => {
    const checks = readChecks(
      line(0, 'launch') +
        line(1, 'check', { label: 'First' }) +
        playing(1, 61, 'a', 0) +
        line(70, 'check', { label: 'Second' }) +
        playing(71, 131, 'b', 0),
      '',
    )

    expect(checks.map(({ label, items }) => [label, items.map(({ item }) => item)])).toEqual([
      ['First', ['a']],
      ['Second', ['b']],
    ])
  })
})

describe('the JavaScript timestamps of a check', () => {
  const inBackground = { from: s(10), to: s(3811) }

  it('show how long JavaScript ran in the background before it first stopped, and each gap', () => {
    const [check] = readChecks(lockedHour, beats(0, 40) + beats(1800, 1810) + beats(3811, 3826))

    expect(check.background).toEqual([
      {
        ...inBackground,
        timestamps: 10,
        ranFor: 30_000,
        gaps: [
          { from: s(40), to: s(1800) },
          { from: s(1810), to: s(3811) },
        ],
      },
    ])
  })

  it('show no gap when JavaScript ran throughout', () => {
    const [check] = readChecks(lockedHour, beats(0, 3820))

    expect(check.background).toEqual([{ ...inBackground, timestamps: 761, ranFor: 3_801_000, gaps: [] }])
  })

  it('show that JavaScript never ran in the background', () => {
    const [check] = readChecks(lockedHour, beats(0, 5) + beats(3811, 3820))

    expect(check.background).toEqual([{ ...inBackground, timestamps: 0, ranFor: 0, gaps: [{ from: s(5), to: s(3811) }] }])
  })

  it('end the time in the background at the last record when iOS ended the app there', () => {
    const [check] = readChecks(
      line(0, 'check', { label: 'An hour locked' }) +
        line(10, 'background') +
        playing(10, 610, 'a', 0) +
        line(5000, 'launch').replace('r1', 'r2'),
      beats(0, 20) + beats(5001, 5011),
    )

    expect(check.background).toEqual([
      { from: s(10), to: s(610), timestamps: 3, ranFor: 10_000, gaps: [{ from: s(20), to: s(610) }] },
    ])
  })

  it('say nothing about what native audio played', () => {
    const [with_, without] = [readChecks(lockedHour, beats(0, 40)), readChecks(lockedHour, '')]

    expect(with_[0].items).toEqual(without[0].items)
    expect(with_[0].longestLocked).toEqual(without[0].longestLocked)
  })
})
