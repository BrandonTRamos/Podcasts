import { expect, test, vi } from 'vitest'
import { beginStop, dispatch, stalled } from './dispatch'
import { type Control, type Job, minute } from './queue'

const now = 5_000_000_000
const enabled = async () => true
function fixture(initial: Partial<Control> = {}) {
  let control: Control = {
    instance: 'host', mode: 'active', phase: 'idle', generation: 1, calendar: { at: now, through: now, since: {} },
    ...initial,
  }
  const queue = {
    control: async () => control,
    change: async (f: (s: Control) => Control | undefined) => {
      const next = f(control)
      if (!next) return false
      control = next
      return true
    },
    due: vi.fn(async (): Promise<Job[]> => [{} as Job]),
  }
  const host = {
    id: 'host', status: vi.fn(async () => 'stopped'), start: vi.fn(async () => {}), stop: vi.fn(async () => {}),
  }
  return { queue, host }
}

test('no work, closed gate, disabled worker, wrong machine and provider cooldown cannot start EC2', async () => {
  for (const state of [{}, { mode: 'off' as const }, { instance: 'other' }, { pauseUntil: now + 1 }]) {
    const { queue, host } = fixture(state)
    await dispatch(queue, host, async () => false, () => now)
    if (!Object.keys(state).length) queue.due.mockResolvedValue([])
    await dispatch(queue, host, enabled, () => now)
    expect(host.start).not.toHaveBeenCalled()
  }
})

test('concurrent hourly and manual calls share a wake lease and respect the daily start budget', async () => {
  const { queue, host } = fixture({ usage: { day: Math.floor(now / 86_400_000), starts: 23 } })
  const run = () => dispatch(queue, host, enabled, () => now)
  const results = await Promise.all([run(), run(), run()])
  expect(results.filter(status => status === 'started')).toHaveLength(1)
  expect(await run()).toBe('capped')
  expect(host.start).toHaveBeenCalledTimes(1)
  expect(await dispatch(queue, host, enabled, () => now + 86_400_000)).toBe('started')
})

test('a missed wake releases its lease for the next unchanged refresh', async () => {
  const { queue, host } = fixture()
  host.start.mockRejectedValueOnce(new Error('EC2 unavailable'))
  await expect(dispatch(queue, host, enabled, () => now)).rejects.toThrow('EC2 unavailable')
  expect((await queue.control()).wake).toBeUndefined()
  expect(await dispatch(queue, host, enabled, () => now)).toBe('started')
})

test('arrival before stop cancels it, arrival after stop waits for a fresh boot', async () => {
  const { queue, host } = fixture({ phase: 'running', boot: 'first', started: now - 1000, beat: now })
  expect(await beginStop(queue, 'first', 0, now)).toBe(false)
  expect(await beginStop(queue, 'stale', 1, now)).toBe(false)
  expect(await dispatch(queue, host, enabled, () => now)).toBe('started')
  const second = fixture({ phase: 'running', boot: 'second', started: now, beat: now })
  expect(await beginStop(second.queue, 'second', 1, now)).toBe(true)
  second.host.status.mockResolvedValueOnce('running').mockResolvedValueOnce('stopping')
  const wait = vi.fn(async () => {})
  expect(await dispatch(second.queue, second.host, enabled, () => now, wait)).toBe('started')
  expect(wait).toHaveBeenCalledTimes(2)
  expect(second.host.start).toHaveBeenCalledTimes(1)
})

test('a long stop is bounded, leaves work queued and honors a revoked gate', async () => {
  const { queue, host } = fixture({ phase: 'stopping', stopping: now })
  host.status.mockResolvedValue('stopping')
  let clock = now
  expect(await dispatch(queue, host, enabled, () => clock, async () => { clock += 10_000 })).toBe('deferred')
  expect((await queue.control()).wake).toBeUndefined()
  host.status.mockResolvedValue('stopped')
  const gate = vi.fn().mockResolvedValueOnce(true).mockResolvedValue(false)
  expect(await dispatch(queue, host, gate, () => clock)).toBe('empty')
  expect(host.start).not.toHaveBeenCalled()
})

test('stalls stop and disarm the instance even without work, but a new heartbeat wins the race', async () => {
  for (const state of [
    { phase: 'running', started: now, beat: now - 5 * minute },
    { phase: 'running', started: now - 46 * minute, beat: now },
    { phase: 'starting', started: now - 6 * minute },
    { phase: 'stopping', stopping: now - 4 * minute },
  ] as const) {
    const { queue, host } = fixture(state)
    host.status.mockResolvedValue('running')
    queue.due.mockResolvedValue([])
    expect(stalled(await queue.control(), now)).toBe(true)
    expect(await dispatch(queue, host, enabled, () => now)).toBe('watchdog')
    expect(host.stop).toHaveBeenCalledOnce()
    expect((await queue.control()).mode).toBe('fault')
    expect(host.start).not.toHaveBeenCalled()
  }
  const { queue, host } = fixture({ phase: 'running', started: now, beat: now - 5 * minute })
  host.status.mockImplementation(async () => {
    await queue.change(s => ({ ...s, beat: now }))
    return 'running'
  })
  expect(await dispatch(queue, host, enabled, () => now)).toBe('live')
  expect(host.stop).not.toHaveBeenCalled()
})
