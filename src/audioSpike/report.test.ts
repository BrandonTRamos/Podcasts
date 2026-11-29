import { describe, expect, it } from 'vitest'
import { describeCheck } from './describe'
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
      { item: 'a', startedAt: s(2), position: 1800, byItself: false, app: 'active', locked: false, silenceBefore: null },
      { item: 'b', startedAt: s(1803), position: 0, byItself: true, app: 'background', locked: true, silenceBefore: 1000 },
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

  it('say when the phone was unlocked, and do not count playback before and after that as one', () => {
    const text =
      line(0, 'check', { label: 'An hour locked' }) +
      line(1, 'locked') +
      playing(10, 1200, 'a', 0) +
      line(1202, 'unlocked') +
      line(1207, 'locked') +
      playing(1210, 1510, 'a', 1200) +
      line(1515, 'unlocked')
    const [check] = readChecks(text, '')

    expect(check.unlocks).toEqual([
      { at: s(1202), lockedAgain: s(1207) },
      { at: s(1515), lockedAgain: null },
    ])
    expect(check.longestLocked).toEqual({ from: s(10), to: s(1200) })
    const said = describeCheck(check).filter((each) => each.startsWith('The phone was UNLOCKED'))
    expect(said).toEqual([expect.stringContaining('locked again at'), expect.stringContaining('not locked again')])
  })

  it('say that the phone was unlocked when iOS did not report it but a later record shows it', () => {
    const [check] = readChecks(
      line(0, 'check', { label: 'An hour locked' }) +
        line(1, 'locked') +
        // Written while iOS was still locking the phone.
        playing(2, 2, 'a', 0, { locked: false }) +
        playing(12, 62, 'a', 10) +
        playing(72, 82, 'a', 70, { locked: false }) +
        playing(92, 102, 'a', 90),
      '',
    )

    expect(check.unlocks).toEqual([{ at: s(72), lockedAgain: s(92) }])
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

    expect(check.relaunches).toEqual([{ from: s(60), to: s(900), player: { at: s(60), status: 'playing' } }])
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

  it('show which build ran the check, and which one it was opened again as', () => {
    const r2 = (text: string) => text.replaceAll('"r1"', '"r2"')
    const [check, next] = readChecks(
      line(0, 'launch', { build: '12.1' }) +
        line(1, 'check', { label: 'First' }) +
        r2(line(90, 'launch', { build: '13.1' }) + line(100, 'check', { label: 'Second' })),
      '',
    )

    expect([check.build, next.build]).toEqual(['12.1', '13.1'])
    expect(describeCheck(check)[0]).toContain('build 12.1')
    expect(describeCheck(check).find((each) => each.startsWith('The app STOPPED RUNNING'))).toContain('(build 13.1)')
    expect(describeCheck(readChecks(line(0, 'check'), '')[0])[0]).toContain('build unknown')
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

describe('play, then lock at once', () => {
  const pressed = line(0, 'check', { label: 'Play and lock at once' }) + line(0, 'queue') + line(0.1, 'play', { by: 'app' })
  const left = line(1, 'inactive') + line(1.5, 'background')
  const lockedLate = line(12, 'locked')
  const back = line(70, 'unlocked') + line(71, 'foreground') + line(71.5, 'active')
  const start = (text: string) => readChecks(text, '')[0].start.when

  it('tells a start before the lock by its time, even when its record was written after the app had gone', () => {
    const writtenAfter = line(0.5, 'status', { item: 'a', position: 0, status: 'playing', ...locked })
    const left = line(2, 'inactive') + line(2.5, 'background')
    expect(start(pressed + left + writtenAfter + playing(9, 59, 'a', 8.5) + lockedLate + back)).toBe('before')
  })

  it('tells a start in the background, before iOS reported the lock and after it', () => {
    expect(start(pressed + left + playing(4, 64, 'a', 0, { locked: false }) + lockedLate + back)).toBe('away')
    expect(start(pressed + left + lockedLate + playing(20, 60, 'a', 0) + back)).toBe('away')
    expect(start(pressed + left + playing(4, 64, 'a', 0, { locked: false }))).toBe('away')
  })

  it('tells a start only on returning, or only once the phone was unlocked', () => {
    expect(start(pressed + left + lockedLate + back + playing(72, 132, 'a', 0, { app: 'active', locked: false }))).toBe('back')
    expect(start(pressed + left + lockedLate + line(70, 'unlocked') + playing(71, 131, 'a', 0, { locked: false }))).toBe('back')
  })

  it('tells that it never started', () => {
    expect(start(pressed + left + lockedLate + back)).toBe('never')
  })

  it.each([
    ['as the app was becoming inactive', left, playing(0.6, 60, 'a', 0)],
    ['between the app being inactive and in the background', left, playing(1.2, 60, 'a', 0)],
    ['just after the app went to the background', left, playing(2, 62, 'a', 0)],
    ['before a lock that iOS reported late, with nothing else to time it by', '', playing(4, 64, 'a', 0) + line(12, 'locked')],
    ['just before returning', left, playing(68, 128, 'a', 0)],
    ['for a moment while locked, and again only on returning', left,
      playing(20, 20, 'a', 0) + line(21, 'status', { item: 'a', position: 1, status: 'waiting' }) + back + playing(72, 132, 'a', 1)],
    ['a little at some point between two records far apart', left,
      playing(4, 4, 'a', 0) + back + playing(72, 132, 'a', 3)],
  ])('says it is unclear when it started %s', (_, leaving, played) => {
    const returned = played.includes('"foreground"') ? '' : back
    expect(start(pressed + leaving + played + returned)).toBe('unclear')
  })

  it('says it is unclear when the check did not test it, or the records stop too soon', () => {
    const notTold = line(0, 'check', { label: 'Play and lock at once' }) + line(0, 'queue')
    const toldLate = notTold + left + line(3, 'play', { by: 'app' })
    const toldOnReturning = notTold + left + back + line(72, 'play', { by: 'app' })

    expect(start(notTold + left + back)).toBe('unclear')
    expect(start(toldLate + back)).toBe('unclear')
    expect(start(toldOnReturning + playing(73, 133, 'a', 0))).toBe('unclear')
    expect(start(pressed)).toBe('unclear')
    expect(start(pressed + line(1, 'inactive') + playing(3, 63, 'a', 0))).toBe('unclear')
  })

  it('says it is unclear when play or pause was pressed again before it started, or while it did not', () => {
    const remote = (what: string) => line(20, what, { by: 'remote', item: 'a', position: 0, status: 'waiting' })

    expect(start(pressed + left + remote('play') + playing(21, 61, 'a', 0) + back)).toBe('unclear')
    expect(start(pressed + left + remote('pause') + back)).toBe('unclear')
    expect(start(pressed + left + back + line(75, 'pause', { by: 'app' }))).toBe('never')
    expect(start(pressed + left + playing(4, 64, 'a', 0) + line(65, 'pause', { by: 'app' }) + back)).toBe('away')
  })

  it('says it is unclear when the app stopped running before it was back, whatever happened after that', () => {
    const r2 = (text: string) => text.replaceAll('"r1"', '"r2"')
    const later = r2(line(90, 'launch') + line(91, 'foreground') + line(150, 'background') + line(300, 'foreground'))

    expect(start(pressed + later)).toBe('unclear')
    expect(start(pressed + left + later)).toBe('unclear')
  })

  it('says it is unclear when the time away was too short for not starting in it to mean much', () => {
    const soon = line(10, 'unlocked') + line(11, 'foreground')

    expect(start(pressed + left + soon)).toBe('unclear')
    expect(start(pressed + left + soon + playing(12, 72, 'a', 0))).toBe('unclear')
    expect(start(pressed + left + playing(3, 3, 'a', 0) + playing(9, 69, 'a', 6) + line(10, 'foreground'))).toBe('away')
  })

  it('does not take the app being inactive for a moment, then active again, for the lock', () => {
    const glance = line(1, 'inactive') + line(2, 'active')
    expect(start(pressed + glance + playing(5, 25, 'a', 0) + line(30, 'inactive') + line(31, 'background'))).toBe('before')
  })

  it('looks at the first time away alone, not at later ones', () => {
    const again = line(80, 'inactive') + line(81, 'background')
    expect(start(pressed + left + lockedLate + back + again + playing(90, 150, 'a', 0))).toBe('back')
  })

  it('is put in words that a later step can ask for', () => {
    const says = (text: string) => describeCheck(readChecks(text, '')[0]).find((each) => each.startsWith('First sound'))

    expect(says(pressed + playing(0.2, 20.2, 'a', 0) + line(30, 'inactive') + line(31, 'background'))).toContain('BEFORE')
    expect(says(pressed + left + playing(4, 64, 'a', 0) + back)).toContain('WHILE AWAY')
    expect(says(pressed + left + back + playing(72, 132, 'a', 0))).toContain('ONLY ON RETURNING')
    expect(says(pressed + left + back)).toContain('NEVER')
    expect(says(pressed + left + playing(1.2, 61.2, 'a', 0) + back)).toMatch(/UNCLEAR: ./)
  })
})

describe('moving to where the check starts', () => {
  const check = (jump: string, position: number) =>
    readChecks(
      line(0, 'check', { label: 'An hour locked' }) + line(0, 'queue') + jump + line(2, 'play') + playing(3, 63, 'a', position),
      '',
    )[0]
  const asked = line(1, 'seek', { to: 1800, item: 'a', position: 0, status: 'paused' })
  const answered = (finished: boolean, position: number) =>
    line(1.5, 'seeked', { finished, item: 'a', position, status: 'paused' })
  const says = (from: ReturnType<typeof check>) => describeCheck(from).filter((each) => /^(Moving|a started)/.test(each))

  it('shows where it got to, and where the first item started', () => {
    const worked = check(asked + answered(true, 1799), 1799)

    expect(worked.jumps).toEqual([{ asked: 1800, arrived: 1799, failed: false }])
    expect(says(worked)).toEqual(['Moving to 30:00: got to 29:59', expect.stringMatching(/^a started at .*, at 29:59 in it/)])
  })

  it.each([
    ['it did not finish', answered(false, 0)],
    ['it ended up somewhere else', answered(true, 900)],
    ['nothing says that it finished', ''],
  ])('shows that it failed when %s', (_, answer) => {
    const failed = check(asked + answer, 0)

    expect(failed.jumps).toMatchObject([{ asked: 1800, failed: true }])
    expect(says(failed)[0]).toMatch(/^Moving to 30:00 FAILED/)
  })
})

describe('the app or its page starting again', () => {
  const r2 = (text: string) => text.replaceAll('"r1"', '"r2"')
  const pageLoaded = (seconds: number) => `${s(seconds)} launch hidden\n`

  it('does not let a quick relaunch look like unbroken running', () => {
    const [check] = readChecks(
      line(0, 'check', { label: 'An hour locked' }) +
        line(10, 'background') +
        playing(10, 60, 'a', 0) +
        r2(line(62, 'launch') + line(63, 'background') + playing(65, 125, 'a', 55)),
      beats(0, 60) + pageLoaded(63) + beats(63, 125),
    )

    expect(check.longestLocked).toEqual({ from: s(65), to: s(125) })
    expect(check.relaunches).toMatchObject([{ from: s(60), to: s(62) }])
    expect(check.background.map(({ from, to, end }) => ({ from, to, end }))).toEqual([
      { from: s(10), to: s(60), end: 'ended' },
      { from: s(63), to: s(125), end: 'records end' },
    ])
    const said = describeCheck(check).filter((each) => each.startsWith('In the background'))
    expect(said[0]).not.toContain('THROUGHOUT')
    expect(check.pageLoads).toEqual([{ at: s(63), relaunched: true }])
  })

  it.each([
    ['playing', 'was playing'],
    ['waiting', 'was waiting to play'],
    ['paused', 'was paused'],
  ])('says what the player last did before the app stopped running, and not who stopped it: %s', (status, said) => {
    const [check] = readChecks(
      line(0, 'check', { label: 'An hour locked' }) +
        playing(0, 60, 'a', 0) +
        line(61, 'status', { item: 'a', position: 61, status }) +
        line(62, 'inactive') +
        r2(line(900, 'launch')),
      '',
    )

    expect(check.relaunches).toEqual([{ from: s(62), to: s(900), player: { at: s(61), status } }])
    const ended = describeCheck(check).find((each) => each.startsWith('The app STOPPED RUNNING'))
    expect(ended).toContain(said)
    expect(ended).toContain('can’t tell whether iOS or you ended it')
  })

  it('says when there was no record of the player in the run that stopped', () => {
    const [check] = readChecks(line(0, 'check', { label: 'An hour locked' }) + r2(line(9, 'launch')) + line(20, 'launch', {}), '')

    expect(check.relaunches.map(({ player }) => player)).toEqual([null, null])
    expect(describeCheck(check).join()).toContain('There is no record of the player')
  })

  it('notices another run of the app even without its launch record', () => {
    const [check] = readChecks(
      line(0, 'check', { label: 'An hour locked' }) +
        line(10, 'background') +
        playing(10, 60, 'a', 0) +
        r2(line(62, 'foreground')),
      '',
    )

    expect(check.relaunches).toMatchObject([{ from: s(60), to: s(62) }])
    expect(check.background).toMatchObject([{ from: s(10), to: s(60), end: 'ended' }])
  })

  it('shows the page loading again by itself, however soon, and does not call that running throughout', () => {
    const [check] = readChecks(lockedHour, beats(0, 1000) + pageLoaded(1002) + beats(1002, 3820))

    expect(check.relaunches).toEqual([])
    expect(check.pageLoads).toEqual([{ at: s(1002), relaunched: false }])
    expect(check.background[0]).toMatchObject({ gaps: [], ranFor: 990_000, pageLoads: 1, stoppedAt: null })
    const said = describeCheck(check)
    expect(said.find((each) => each.startsWith('In the background'))).toMatch(/ran for 16:30 without a break, then its PAGE LOADED AGAIN \(1 time\)/)
    expect(said).toContainEqual(expect.stringMatching(/^The page LOADED AGAIN at .*the app had not started again/))
  })

  it('does not call the page loading again after a gap resuming', () => {
    const [check] = readChecks(lockedHour, beats(0, 1000) + pageLoaded(1500) + beats(1500, 3820))

    expect(check.background[0]).toMatchObject({ pauses: 0, pageLoads: 1, gaps: [{ from: s(1000), to: s(1500) }] })
  })

  it('counts a page that loads as the app comes back as stopping, and still shows it', () => {
    const [check] = readChecks(lockedHour, beats(0, 1000) + pageLoaded(3810) + beats(3810, 3820))

    expect(check.background[0]).toMatchObject({ pauses: 0, pageLoads: 0, stoppedAt: s(1000) })
    expect(check.pageLoads).toEqual([{ at: s(3810), relaunched: false }])
  })

  it('says nothing about JavaScript for a time when the test screen had not been opened again', () => {
    const text =
      line(0, 'check', { label: 'An hour locked' }) +
      r2(line(62, 'launch') + line(70, 'background') + line(500, 'foreground') + line(600, 'background') + line(700, 'foreground'))
    const { background, ...check } = readChecks(text, beats(0, 60) + pageLoaded(550) + beats(550, 595))[0]

    expect(background.map(({ screenOpen }) => screenOpen)).toEqual([false, true])
    const said = describeCheck({ ...check, background }).filter((each) => /In the background|JavaScript gap/.test(each))
    expect(said[0]).toMatch(/: the test screen was not open, so this says nothing about JavaScript$/)
    expect(said[1]).toContain('JavaScript did NOT run')
  })

  it('keeps each page load with its own check, and takes one load for each relaunch', () => {
    const checks = readChecks(
      line(5, 'check', { label: 'First' }) + r2(line(20, 'launch') + line(40, 'check', { label: 'Second' })),
      pageLoaded(1) + pageLoaded(25) + pageLoaded(30) + pageLoaded(50),
    )

    expect(checks.map(({ pageLoads }) => pageLoads)).toEqual([
      [
        { at: s(25), relaunched: true },
        { at: s(30), relaunched: false },
      ],
      [{ at: s(50), relaunched: false }],
    ])
  })
})

describe('the JavaScript timestamps of a check', () => {
  const inBackground = { from: s(10), to: s(3811), end: 'back' }

  it('show how long JavaScript ran in the background before it first stopped, and each gap', () => {
    const [check] = readChecks(lockedHour, beats(0, 40) + beats(1800, 1810) + beats(3811, 3826))

    expect(check.background).toEqual([
      {
        ...inBackground,
        timestamps: 10,
        ranFor: 30_000,
        pauses: 1,
        stoppedAt: s(1810),
        every: null,
        pageLoads: 0,
        screenOpen: true,
        gaps: [
          { from: s(40), to: s(1800) },
          { from: s(1810), to: s(3811) },
        ],
      },
    ])
  })

  it('show no gap when JavaScript ran throughout', () => {
    const [check] = readChecks(lockedHour, beats(0, 3820))

    expect(check.background).toEqual([
      { ...inBackground, timestamps: 761, ranFor: 3_801_000, pauses: 0, stoppedAt: null, every: null, pageLoads: 0, screenOpen: true, gaps: [] },
    ])
  })

  it('show that JavaScript never ran in the background', () => {
    const [check] = readChecks(lockedHour, beats(0, 5) + beats(3811, 3820))

    expect(check.background).toEqual([
      {
        ...inBackground,
        timestamps: 0,
        ranFor: 0,
        pauses: 0,
        stoppedAt: s(5),
        every: null,
        pageLoads: 0,
        screenOpen: true,
        gaps: [{ from: s(5), to: s(3811) }],
      },
    ])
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
      {
        from: s(10),
        to: s(610),
        end: 'ended',
        timestamps: 3,
        ranFor: 10_000,
        pauses: 0,
        stoppedAt: s(20),
        every: null,
        pageLoads: 0,
        screenOpen: true,
        gaps: [{ from: s(20), to: s(610) }],
      },
    ])
  })

  describe('tell apart', () => {
    /** In the background from 10 s to 3811 s. */
    const look = (javaScript: string) => {
      const [check] = readChecks(lockedHour, javaScript)
      const said = describeCheck(check)
      const at = said.findIndex((each) => each.startsWith('In the background'))
      return { ...check.background[0], said: said[at], gapLines: said.slice(at + 1).filter((each) => each.includes('JavaScript gap')) }
    }

    it('running throughout', () => {
      const { pauses, stoppedAt, every, said } = look(beats(0, 3820))
      expect({ pauses, stoppedAt, every }).toEqual({ pauses: 0, stoppedAt: null, every: null })
      expect(said).toContain('ran THROUGHOUT')
    })

    it('stopping for good', () => {
      const { pauses, stoppedAt, said } = look(beats(0, 40) + beats(3812, 3820))
      expect({ pauses, stoppedAt }).toEqual({ pauses: 0, stoppedAt: s(40) })
      expect(said).toContain('ran for 0:30 without a break, then STOPPED')
      expect(said).toContain('until the app came back')
      expect(said).not.toContain('RESUMED')
    })

    it('stopping for good, when it starts again just before iOS says that the app is back', () => {
      const { pauses, stoppedAt, timestamps } = look(beats(0, 40) + beats(3809, 3820))
      expect({ pauses, stoppedAt, timestamps }).toEqual({ pauses: 0, stoppedAt: s(40), timestamps: 7 })
    })

    it('pausing and resuming, with how many gaps, how long they are in all, and the longest', () => {
      const { pauses, stoppedAt, said } = look(beats(0, 40) + beats(100, 1800) + beats(1900, 3820))
      expect({ pauses, stoppedAt }).toEqual({ pauses: 2, stoppedAt: null })
      expect(said).toContain('ran for 0:30 without a break, then PAUSED AND RESUMED (2 times)')
      expect(said).not.toContain('STOPPED')
      expect(said).toContain('2 gaps of over 12.5 s: 2:40 in all, the longest 1:40')
    })

    it('pausing and resuming, then stopping for good', () => {
      const { pauses, stoppedAt, said } = look(beats(0, 40) + beats(100, 1800))
      expect({ pauses, stoppedAt }).toEqual({ pauses: 1, stoppedAt: s(1800) })
      expect(said).toMatch(/PAUSED AND RESUMED \(1 time\), then STOPPED/)
    })

    it('running slowly, with gaps and without', () => {
      let slow = ''
      for (let at = 0; at <= 3820; at += 10) slow += beats(at, at)
      const { every, gaps, said } = look(slow)
      expect({ every, gaps }).toEqual({ every: 10_000, gaps: [] })
      expect(said).toContain('SLOWLY')
      expect(said).not.toContain('THROUGHOUT')

      let slower = beats(0, 40)
      for (let at = 100; at <= 3760; at += 60) slower += beats(at, at)
      const withGaps = look(slower)
      expect(withGaps.every).toBe(60_000)
      expect(withGaps.stoppedAt).toBeNull()
      expect(withGaps.said).toMatch(/SLOWLY.*every 1:00/)
    })

    it('never running', () => {
      expect(look(beats(0, 5) + beats(3812, 3820)).said).toContain('JavaScript did NOT run')
    })

    it('a time too short for a timestamp to be missed', () => {
      const brief = line(0, 'check') + line(11, 'background') + line(14, 'foreground')
      const said = describeCheck(readChecks(brief, beats(0, 10) + beats(15, 20))[0])
      expect(said.find((each) => each.startsWith('In the background'))).toContain('too short to say whether JavaScript ran')
    })

    it('and say how many gaps are not listed', () => {
      let often = ''
      for (let at = 0; at <= 3600; at += 300) often += beats(at, at + 250)
      const { gaps, gapLines } = look(often)
      expect(gaps).toHaveLength(12)
      expect(gapLines).toHaveLength(11)
      expect(gapLines.at(-1)).toBe('JavaScript gaps left out of this list, none longer than those: 2')
    })
  })

  it('say nothing about what native audio played', () => {
    const [with_, without] = [readChecks(lockedHour, beats(0, 40)), readChecks(lockedHour, '')]

    expect(with_[0].items).toEqual(without[0].items)
    expect(with_[0].longestLocked).toEqual(without[0].longestLocked)
  })
})
