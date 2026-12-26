import { expect, test, vi } from 'vitest'
import { analysisWindows, selectIntervals } from './candidates.ts'
import { Throttled, Transient } from './appServer.ts'
import { clipLimit, runClips, type ClipOptions } from './clipWorkers.ts'
import { request } from './test/astra.ts'

function deferred() {
  let resolve!: () => void
  const promise = new Promise<void>(done => { resolve = done })
  return { resolve, promise }
}

const reply = (...candidates: unknown[]) => JSON.stringify({ complete: true, candidates })
const ad = (start: number, end: number) => ({
  start, end, category: 'paid-spot', evidence: 'offer', confidence: 0.94, continuesBefore: false, continuesAfter: false,
})

function fixture() {
  const starts: number[] = []
  const finished: number[] = []
  const encoded: number[] = []
  const threads = new Set<string>()
  let active = 0, peak = 0, opened = 0, closed = 0, reservations = 0, prepared = 0
  function run(count: number, options: ClipOptions, respond: (index: number, closed: Promise<void>) => Promise<string>, duration = count * 440) {
    return runClips(async () => {
      prepared++
      return analysisWindows(duration)
    }, async (_, index) => {
      encoded.push(index)
      return String(index)
    }, () => {
      opened++
      const stopped = deferred()
      let current = -1
      let busy = false
      let thread = ''
      return {
        async request(method, params) {
          if (method === 'thread/start') {
            expect(busy).toBe(false)
            thread = String(threads.size)
            threads.add(thread)
          }
          if (method === 'turn/start') {
            const { input, threadId } = params as { input: { path: string }[], threadId: string }
            expect(threadId).toBe(thread)
            busy = true
            current = Number(input[1].path)
          }
          return request(method, thread)
        },
        async readTurn() {
          starts.push(current)
          peak = Math.max(peak, ++active)
          try {
            const text = await respond(current, stopped.promise)
            finished.push(current)
            return text
          } finally {
            active--
            busy = false
          }
        },
        close() {
          closed++
          stopped.resolve()
        },
      }
    }, async () => { reservations++ }, options)
  }
  return { run, starts, finished, encoded, stats: () => ({ active, peak, opened, closed, reservations, prepared, threads: threads.size }) }
}

test('dynamic dispatch preserves a cross-window spot, duplicate and short editorial gap in source order', async () => {
  const responses = [
    reply({ ...ad(428, 480), continuesAfter: true }),
    reply({ ...ad(0, 50), continuesBefore: true }, ad(455, 466), { ...ad(466, 467), category: 'editorial' }),
    reply(ad(15, 26), ad(27, 41)), reply(),
  ]
  const sequential = fixture()
  const reference = await sequential.run(4, { concurrency: 1 }, async i => responses[i])
  expect(sequential.finished).toEqual([0, 1, 2, 3])
  expect(sequential.stats()).toMatchObject({ peak: 1, opened: 1, closed: 1, threads: 4 })
  const parallel = fixture()
  const last = deferred()
  const result = await parallel.run(4, { concurrency: 2 }, async i => {
    if (!i) await last.promise
    if (i === 3) last.resolve()
    return responses[i]
  })
  expect(parallel.finished.slice(0, 2)).toEqual([1, 2])
  expect(parallel.stats()).toEqual({ active: 0, peak: 2, opened: 2, closed: 2, reservations: 4, prepared: 1, threads: 4 })
  expect(result).toEqual(reference)
  expect(selectIntervals(1760, result)).toEqual([{ start: 428, end: 490 }, { start: 895, end: 906 }, { start: 907, end: 921 }])
})

test('the final Big Picture spot survives either continuation flag at every dispatch limit', async () => {
  const duration = 4643.0040625
  const expected = [{ start: 50.54, end: 167.18 }, { start: 2740.4, end: 2894.6 }, { start: 4580.88, end: duration }]
  for (const continuesAfter of [true, false]) {
    const responses = new Map([
      [0, reply(ad(50.54, 167.18))],
      [6, reply(ad(100.4, 254.6))],
      [10, reply({ ...ad(180.88, 213.88), category: 'sponsor-read' },
        { ...ad(214.4, duration - 4400), evidence: 'Coca-Cola spot, tagline and music fade', continuesAfter })],
    ])
    for (const concurrency of [1, 4, 6]) {
      const group = fixture()
      const result = await group.run(11, { concurrency }, async i => responses.get(i) ?? reply(), duration)
      expect(selectIntervals(duration, result)).toEqual(expected)
      expect(result.at(-1)).toMatchObject({ start: 4614.4, end: duration, confidence: 0.94 })
    }
  }
})

test('simultaneous episodes share six slots, even when both have more work', async () => {
  expect(clipLimit()).toBe(6)
  for (const n of [0, -1, 1.25, NaN, 17]) expect(() => clipLimit(n)).toThrow()
  const both = fixture()
  const full = deferred()
  const result = await Promise.all([1, 2].map(() => both.run(8, {}, async () => {
    if (both.starts.length === 6) full.resolve()
    await full.promise
    return reply()
  })))
  expect(result).toEqual([[], []])
  expect(both.stats()).toMatchObject({ peak: 6, prepared: 2, threads: 16, reservations: 16, active: 0 })
})

test('transient retry keeps sibling results and encoded clips, reserves another turn and replaces its connection', async () => {
  const group = fixture()
  const retry = vi.fn()
  const results = await group.run(2, { retry }, async i => {
    if (i === 1 && !retry.mock.calls.length) throw new Transient()
    return reply(ad(1, 10))
  })
  expect(results.map(x => x.start)).toEqual([1, 441])
  expect(group.encoded.sort()).toEqual([0, 1])
  expect(group.starts.filter(i => i === 0)).toHaveLength(1)
  expect(group.stats()).toMatchObject({ threads: 3, reservations: 3, prepared: 1, opened: 3, closed: 3 })
  expect(retry).toHaveBeenCalledOnce()
})

test('exhausted retries fail the whole analysis', { timeout: 8000 }, async () => {
  const group = fixture()
  await expect(group.run(1, {}, async () => { throw new Transient() })).rejects.toBeInstanceOf(Transient)
  expect(group.stats()).toMatchObject({ opened: 3, closed: 3, reservations: 3 })
})

test.each(['throttle', 'malformed', 'cancel'])('%s aborts sibling turns and prevents further dispatch', async failure => {
  const controller = new AbortController()
  const group = fixture()
  const both = deferred()
  const throttle = vi.fn()
  const task = group.run(5, { concurrency: 2, signal: controller.signal, throttle }, async (i, stopped) => {
    if (i === 1) {
      both.resolve()
      await stopped
      throw new Error('disconnected')
    }
    await both.promise
    if (failure === 'throttle') throw new Throttled()
    if (failure === 'cancel') controller.abort(new Error('cancel'))
    return '{}'
  })
  if (failure === 'throttle') await expect(task).rejects.toBeInstanceOf(Throttled)
  else await expect(task).rejects.toThrow(failure === 'cancel' ? /cancel/ : /Incomplete/)
  expect(throttle).toHaveBeenCalledTimes(failure === 'throttle' ? 1 : 0)
  expect(group.stats()).toMatchObject({ active: 0, opened: 2, closed: 2, reservations: 2 })
  expect(group.encoded).toHaveLength(2)
})

test('a sibling failure during approval cannot spend a turn that will never be sent', async () => {
  const checking = deferred()
  const failed = deferred()
  let checks = 0, reserved = 0, sent = 0
  const work = runClips(async () => analysisWindows(481), async (_, i) => String(i), () => ({
    async request(method) {
      if (method === 'turn/start') sent++
      return request(method)
    },
    async readTurn() {
      await checking.promise
      throw new Error('first turn failed')
    },
    close: failed.resolve,
  }), async () => {
    if (++checks === 2) {
      checking.resolve()
      await failed.promise
    }
  }, { reserve: () => { reserved++ } })
  await expect(work).rejects.toThrow('first turn failed')
  expect(checks).toBe(2)
  expect(sent).toBe(1)
  expect(reserved).toBe(sent)
})
