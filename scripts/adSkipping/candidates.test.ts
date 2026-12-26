import { expect, test } from 'vitest'
import { analysisWindows, parseDetections, reconcile, selectIntervals, type Window } from './candidates.ts'

async function analyzeWindows(duration: number, read: (window: Window) => Promise<string>) {
  const windows = analysisWindows(duration)
  return reconcile(windows, await Promise.all(windows.map(async w => parseDetections(await read(w), w))))
}

const spot = {
  start: 0, end: 16.2, category: 'paid-spot' as const, confidence: 0.98,
  evidence: 'Discount code and purchase instructions.', continuesBefore: false, continuesAfter: false,
}

function recorded(...candidates: unknown[]) {
  return JSON.stringify({ complete: true, candidates })
}

test('covers the entire recording and maps opening and closing spots onto source seconds', async () => {
  const windows: unknown[] = []
  const responses = [recorded(spot), recorded(), recorded({ ...spot, start: 40, end: 40.25 })]
  const candidates = await analyzeWindows(920.25, async window => {
    windows.push(window)
    return responses.shift()!
  })
  expect(windows).toEqual([
    { start: 0, duration: 480, endsRecording: false }, { start: 440, duration: 480, endsRecording: false },
    { start: 880, duration: 40.25, endsRecording: true },
  ])
  expect(candidates).toEqual([
    { start: 0, end: 16.2, category: 'paid-spot', confidence: 0.98, evidence: spot.evidence },
    { start: 920, end: 920.25, category: 'paid-spot', confidence: 0.98, evidence: spot.evidence },
  ])
})

test('editorial brand mentions are preserved for grouping but never qualify', async () => {
  const mentions = recorded({ ...spot, category: 'editorial', evidence: 'Interview about a product.' })
  const result = await analyzeWindows(480, async () => mentions)
  expect(result).toMatchObject([{ category: 'editorial' }])
  expect(selectIntervals(480, result)).toEqual([])
})

test('zero ads requires complete coverage including a final partial window', async () => {
  expect(await analyzeWindows(481, async () => recorded())).toEqual([])
  for (const last of ['', '{}', '{"complete":false,"candidates":[]}', '{"candidates":[]}', 'null',
    '{"complete":true,"candidates":[],"error":"audio missing"}']) {
    await expect(analyzeWindows(481, async ({ start }) => start ? last : recorded())).rejects.toThrow(/incomplete/i)
  }
  await expect(analyzeWindows(0, async () => recorded())).rejects.toThrow()
})

test('invalid predictions invalidate the whole result even after a good window', async () => {
  for (const invalid of [
    { start: -1 }, { end: 42 }, { start: 17 }, { end: 0 }, { start: '1' },
    { category: 'maybe' }, { evidence: ' ' }, { confidence: 1.1 }, { confidence: null },
    { continuesBefore: 'no' }, { continuesAfter: undefined },
  ]) {
    const last = recorded({ ...spot, ...invalid })
    await expect(analyzeWindows(481, async ({ start }) => start ? last : recorded(spot))).rejects.toThrow(/invalid/i)
  }
})

test('a lower score and clipped spillover cannot shorten or veto complete ads in either window', async () => {
  const first = recorded({ ...spot, start: 445, end: 458 }, { ...spot, start: 460, end: 480, continuesAfter: true })
  const next = recorded({ ...spot, start: 6, end: 19, confidence: 0.8 }, { ...spot, start: 19, end: 42 })
  const result = await analyzeWindows(500, async ({ start }) => start ? next : first)
  expect(selectIntervals(500, result)).toEqual([{ start: 445, end: 482 }])
})

test('a sponsor read spanning the overlap uses the two observed edges only once', async () => {
  const read = { ...spot, category: 'sponsor-read' }
  const first = recorded({ ...read, start: 412, end: 480, continuesAfter: true })
  const next = recorded({ ...read, start: 0, end: 62, continuesBefore: true })
  expect(await analyzeWindows(520, async ({ start }) => start ? next : first))
    .toMatchObject([{ start: 412, end: 502, category: 'sponsor-read' }])
})

test('unresolved fragments cannot be published as complete ads or empty results', async () => {
  const edge = { ...spot, start: 450, end: 480, continuesAfter: true }
  for (const [first, last] of [
    [recorded(edge), recorded()],
    [recorded(), recorded({ ...spot, continuesBefore: true })],
    [recorded(edge), recorded({ ...spot, start: 10, end: 60, category: 'editorial' })],
    [recorded(edge), recorded({ ...spot, end: 60, continuesBefore: true, category: 'sponsor-read' })],
    [recorded({ ...spot, continuesAfter: true }), recorded()],
  ]) {
    await expect(analyzeWindows(500, async ({ start }) => start ? last : first)).rejects.toThrow()
  }
})

test('a fully bounded spot can cover the recording, while a truncated one cannot', async () => {
  const full = { ...spot, end: 20 }
  const complete = await analyzeWindows(20, async () => recorded(full))
  expect(selectIntervals(20, complete)).toEqual([{ start: 0, end: 20 }])
  await expect(analyzeWindows(20, async () => recorded({ ...full, continuesAfter: true }))).rejects.toThrow(/unresolved/i)
})

test('only the real end resolves a trailing flag, including a full-length final window', async () => {
  const tail = { ...spot, start: 450, end: 480, confidence: 0.9, continuesAfter: true }
  const read = async ({ start }: Window) => start ? recorded() : recorded(spot, tail)
  expect(selectIntervals(480, await analyzeWindows(480, read))).toEqual([{ start: 0, end: 16.2 }, { start: 450, end: 480 }])
  expect(selectIntervals(481, await analyzeWindows(481, read))).toEqual([{ start: 0, end: 16.2 }])
  for (const end of [479.999, 480.001]) {
    await expect(analyzeWindows(480, async () => recorded({ ...tail, end }))).rejects.toThrow(/invalid/i)
  }
  const complete = await analyzeWindows(480, async () => recorded({ ...tail, end: 479.99, continuesAfter: false }))
  expect(selectIntervals(480, complete)).toEqual([{ start: 450, end: 479.99 }])
})

test('final clip seconds round-trip to the same decoded sample in either decimal representation', async () => {
  for (const [duration, seconds] of [[4643.0040625, 243.0040625], [4643.000125, 243.000125]]) {
    expect(analysisWindows(duration).at(-1)?.duration).toBe(seconds)
    for (const end of [seconds, duration - 4400]) {
      const result = await analyzeWindows(duration, async ({ start }) => start === 4400
        ? recorded({ ...spot, start: 214.4, end, continuesAfter: true }) : recorded())
      expect(selectIntervals(duration, result)).toEqual([{ start: 4614.4, end: duration }])
    }
    for (const end of [seconds - 1 / 16000, seconds + 1 / 16000]) {
      await expect(analyzeWindows(duration, async ({ start }) => start === 4400
        ? recorded({ ...spot, start: 214.4, end, continuesAfter: true }) : recorded())).rejects.toThrow(/invalid/i)
    }
  }
})

test('the true end cannot supply a missing onset or bypass overlap reconciliation', async () => {
  const left = { ...spot, start: 426, end: 480, continuesAfter: true }
  const right = { ...spot, end: 60, continuesBefore: true, continuesAfter: true }
  const join = (first: string) => analyzeWindows(500, async ({ start }) => start ? recorded(right) : first)
  const ambiguousStart = recorded({ ...right, continuesBefore: false })
  await expect(analyzeWindows(500, async ({ start }) => start ? ambiguousStart : recorded(left))).rejects.toThrow(/unresolved/i)
  expect(await join(recorded(left))).toMatchObject([{ start: 426, end: 500 }])
  for (const first of [recorded(), recorded({ ...left, confidence: 0.899 }), recorded(left, { ...left, start: 421 })]) {
    await expect(join(first)).rejects.toThrow(/unresolved/i)
  }
  await expect(analyzeWindows(60, async () => recorded({ ...right, continuesAfter: false }))).rejects.toThrow(/unresolved/i)
})

test('protects editorial endings and short gaps beside a final ad', async () => {
  const ending = { ...spot, start: 17, end: 47, continuesAfter: true }
  const resolve = async (...items: unknown[]) => selectIntervals(47, await analyzeWindows(47, async () => recorded(spot, ...items)))
  for (const evidence of ['outro', 'credits', 'music', 'preview', 'editorial discussion']) {
    const editorial = { ...ending, category: 'editorial', evidence }
    expect(await resolve(editorial)).toEqual([{ start: 0, end: 16.2 }])
    expect(await resolve(ending, editorial)).toEqual([{ start: 0, end: 16.2 }])
  }
  expect(await resolve({ ...ending, confidence: 0.899 })).toEqual([{ start: 0, end: 16.2 }])
  expect(await resolve(ending)).toEqual([{ start: 0, end: 47 }])
  expect(await resolve(ending, ending)).toEqual([{ start: 0, end: 47 }])
  expect(await resolve(ending, { ...ending, start: 25 })).toEqual([{ start: 0, end: 16.2 }])
  expect(await resolve(ending, { ...spot, category: 'editorial', start: 16.2, end: 17 }))
    .toEqual([{ start: 0, end: 16.2 }, { start: 17, end: 47 }])
})

// Recorded from the authenticated smoke test with a 17.85 s synthetic garden show.
test('Astra native audio response retains its supporting cues', async () => {
  const reply = `{"complete":true,"candidates":[{
    "start":5.68,"end":14.32,"category":"sponsor-read","confidence":0.99,
    "evidence":"Explicit sponsor identification, purchase call to action, and discount code for 20% off a first order.",
    "continuesBefore":false,"continuesAfter":false
  }]}`
  expect(await analyzeWindows(17.85, async () => reply)).toEqual([{
    start: 5.68, end: 14.32, category: 'sponsor-read', confidence: 0.99,
    evidence: expect.stringContaining('discount code'),
  }])
})

test('qualifying overlaps and duplicates skip once, bridging a 10ms gap and ignoring a conflicting label', async () => {
  const first = recorded({ ...spot, start: 442, end: 455 }, { ...spot, start: 455, end: 468 },
    { ...spot, start: 470, end: 479 })
  const next = recorded({ ...spot, start: 2, end: 15 }, { ...spot, start: 14, end: 29.99 },
    { ...spot, start: 30, end: 39, category: 'editorial' })
  const result = await analyzeWindows(500, async ({ start }) => start ? next : first)
  const expected = [{ start: 442, end: 479 }]
  expect(selectIntervals(500, result)).toEqual(expected)
  expect(selectIntervals(500, result.toReversed())).toEqual(expected)
})

test('a contradicted continuation cannot erase a resolved earlier break or authorize the partial one', async () => {
  const first = recorded(spot, { ...spot, start: 450, end: 480, continuesAfter: true })
  const next = recorded({ ...spot, start: 10, end: 60, category: 'editorial' })
  expect(selectIntervals(500, await analyzeWindows(500, async ({ start }) => start ? next : first)))
    .toEqual([{ start: 0, end: 16.2 }])
})

test('applying saved source candidates validates the whole set and never selects an editorial label', () => {
  for (const duration of [0, Infinity, NaN]) expect(() => selectIntervals(duration, [spot])).toThrow()
  for (const invalid of [
    { start: -1 }, { end: 21 }, { start: NaN }, { end: Infinity }, { end: 0 }, { confidence: NaN },
    { confidence: 1.01 }, { confidence: -0.01 }, { evidence: ' ' }, { continuesBefore: true },
    { end: 20, continuesAfter: true },
  ]) {
    expect(() => selectIntervals(20, [spot, { ...spot, ...invalid }])).toThrow(/invalid/i)
  }
  expect(selectIntervals(20, [{ ...spot, category: 'editorial' }])).toEqual([])
})

test('a weak duplicate on either side cannot veto two qualifying fragments', async () => {
  const left = { ...spot, start: 420, end: 480, continuesAfter: true }
  const right = { ...spot, end: 60, continuesBefore: true }
  for (const [first, second] of [
    [recorded(spot, left, { ...left, confidence: 0.2 }), recorded(right)],
    [recorded(spot, left), recorded({ ...right, confidence: 0.2 }, right)],
  ]) {
    const result = await analyzeWindows(520, async ({ start }) => start ? second : first)
    expect(selectIntervals(520, result)).toEqual([{ start: 0, end: 16.2 }, { start: 420, end: 500 }])
  }
})

test('qualifying fragments can disagree on the kind of ad but must span the full overlap', async () => {
  const first = recorded(spot, { ...spot, start: 420, end: 480, continuesAfter: true })
  const right = { ...spot, end: 60, continuesBefore: true, category: 'sponsor-read', confidence: 0.9 }
  const resolve = async (second: string) =>
    selectIntervals(520, await analyzeWindows(520, async ({ start }) => start ? second : first))
  expect(await resolve(recorded(right))).toEqual([{ start: 0, end: 16.2 }, { start: 420, end: 500 }])
  expect(await resolve(recorded({ ...right, category: 'editorial' }))).toEqual([{ start: 0, end: 16.2 }])
  expect(await resolve(recorded({ ...right, end: 30 }))).toEqual([{ start: 0, end: 16.2 }])
  expect(await resolve(recorded(right, { ...right, end: 70 }))).toEqual([{ start: 0, end: 16.2 }])
})

test('unresolved strong evidence cannot look ad-free because of an unrelated low score', async () => {
  const weak = { ...spot, confidence: 0.2 }
  const fragment = { ...spot, start: 420, end: 480, continuesAfter: true }
  await expect(analyzeWindows(481, async ({ start }) => start ? recorded() : recorded(weak, fragment))).rejects.toThrow(/unresolved/i)
  for (const response of [recorded(weak), recorded({ ...fragment, confidence: 0.89 })]) {
    expect(selectIntervals(480, await analyzeWindows(480, async () => response))).toEqual([])
  }
})

test('exact repeated fragments supply a single pair of outer edges', async () => {
  const left = { ...spot, start: 420, end: 480, continuesAfter: true }
  const right = { ...spot, end: 60, continuesBefore: true }
  const result = await analyzeWindows(520, async ({ start }) =>
    start ? recorded(right, { ...right, confidence: 0.9 }) : recorded(left, left))
  expect(result).toMatchObject([{ start: 420, end: 500, confidence: 0.98 }])
})

test('groups the December break transitively, including exactly two seconds but no larger gap', () => {
  const spots = [[2740.4, 2830.3], [2831.1, 2862], [2863.1, 2894.2], [2896.2, 2900], [2902.001, 2910]]
    .map(([start, end]) => ({ ...spot, start, end, confidence: 0.9 }))
  expect(selectIntervals(2894.2, spots.slice(0, 3))).toEqual([{ start: 2740.4, end: 2894.2 }])
  expect(selectIntervals(2910, [...spots.toReversed(), { ...spot, start: 2900, end: 2902, confidence: 0.899 }]))
    .toEqual([{ start: 2740.4, end: 2900 }, { start: 2902.001, end: 2910 }])
})

test('an exact two-second decimal gap survives binary addition rounding', () => {
  expect(selectIntervals(4, [{ ...spot, end: 0.47 }, { ...spot, start: 2.47, end: 4 }]))
    .toEqual([{ start: 0, end: 4 }])
})

test('a clipped editorial observation protects the gap across windows without vetoing either ad', async () => {
  const left = recorded({ ...spot, start: 460, end: 479 }, { ...spot, category: 'editorial',
    start: 478, end: 480, confidence: 0.75, continuesAfter: true })
  const right = recorded({ ...spot, start: 40, end: 55 })
  const result = await analyzeWindows(500, async ({ start }) => start ? right : left)
  expect(selectIntervals(500, result)).toEqual([{ start: 460, end: 479 }, { start: 480, end: 495 }])
})
