import { expect, test } from 'vitest'
import { analyzeWindows } from './candidates.ts'

const spot = {
  start: 0, end: 16.2, category: 'paid-spot', confidence: 0.98,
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
    { start: 0, duration: 480 }, { start: 440, duration: 480 }, { start: 880, duration: 40.25 },
  ])
  expect(candidates).toEqual([
    { start: 0, end: 16.2, category: 'paid-spot', confidence: 0.98, evidence: spot.evidence },
    { start: 920, end: 920.25, category: 'paid-spot', confidence: 0.98, evidence: spot.evidence },
  ])
})

test('a fully analyzed episode with only editorial brand mentions has no candidates', async () => {
  const mentions = recorded({ ...spot, category: 'editorial', evidence: 'Interview about a product.' })
  expect(await analyzeWindows(480, async () => mentions)).toEqual([])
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

test('duplicates use the common interval and lower confidence, leaving adjacent spots separate', async () => {
  const first = recorded({ ...spot, start: 445, end: 458 })
  const next = recorded({ ...spot, start: 6, end: 19, confidence: 0.8 }, { ...spot, start: 19, end: 32 })
  const result = await analyzeWindows(500, async ({ start }) => start ? next : first)
  expect(result).toMatchObject([{ start: 446, end: 458, confidence: 0.8 }, { start: 459, end: 472 }])
})

test('a sponsor read spanning the overlap uses the two observed edges only once', async () => {
  const read = { ...spot, category: 'sponsor-read' }
  const first = recorded({ ...read, start: 412, end: 480, continuesAfter: true })
  const next = recorded({ ...read, start: 0, end: 62, continuesBefore: true })
  expect(await analyzeWindows(520, async ({ start }) => start ? next : first))
    .toMatchObject([{ start: 412, end: 502, category: 'sponsor-read' }])
})

test('unresolved partials, contradictory boundaries and conflicting editorial predictions fail closed', async () => {
  const edge = { ...spot, start: 450, end: 480, continuesAfter: true }
  for (const [first, last] of [
    [recorded(edge), recorded()],
    [recorded(), recorded({ ...spot, continuesBefore: true })],
    [recorded(edge), recorded({ ...spot, start: 10, end: 20 })],
    [recorded(edge), recorded({ ...spot, start: 10, end: 60, category: 'editorial' })],
    [recorded(edge), recorded({ ...spot, start: 10, end: 60, category: 'sponsor-read' })],
    [recorded(spot, { ...spot, start: 3 }), recorded()],
    [recorded({ ...spot, continuesAfter: true }), recorded()],
  ]) {
    await expect(analyzeWindows(500, async ({ start }) => start ? last : first)).rejects.toThrow()
  }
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

test('overlap jitter keeps the inner edges of both spots and isolates a separate conflict', async () => {
  const first = recorded(spot, { ...spot, start: 442, end: 455 }, { ...spot, start: 455, end: 468 },
    { ...spot, start: 470, end: 479 })
  const next = recorded({ ...spot, start: 2, end: 15.1 }, { ...spot, start: 15.1, end: 28 },
    { ...spot, start: 30, end: 39, category: 'editorial' })
  expect(await analyzeWindows(500, async ({ start }) => start ? next : first)).toMatchObject([
    { start: 0, end: 16.2 }, { start: 442, end: 455 }, { start: 455.1, end: 468 },
  ])
})

test('a contradicted continuation cannot erase a resolved earlier break or authorize the partial one', async () => {
  const first = recorded(spot, { ...spot, start: 450, end: 480, continuesAfter: true })
  const next = recorded({ ...spot, start: 10, end: 60, category: 'editorial' })
  expect(await analyzeWindows(500, async ({ start }) => start ? next : first)).toMatchObject([{ start: 0, end: 16.2 }])
})
