import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, type TestContext, vi } from 'vitest'
import { analyzeEpisode } from './analysis.ts'
import { render } from './test/render.ts'
import { request as sessionReply } from './test/astra.ts'

// Each fixture starts several FFmpeg processes, including a decoding pass per model clip.
vi.setConfig({ testTimeout: 30_000 })
const mediaTest = test.skipIf(spawnSync('ffmpeg', ['-version']).status !== 0)
const raw = ['-f', 's16le', '-ar', '16000', '-ac', '1']
const bytes = (seconds: number) => Math.round(seconds * 16000) * 2

function tone(seconds: number, hz = 0) {
  const pcm = Buffer.alloc(bytes(seconds))
  for (let offset = 0; offset < pcm.length; offset += 2) {
    pcm.writeInt16LE(Math.round(6000 * Math.sin(Math.PI * hz * offset / 16000)), offset)
  }
  return pcm
}

function spot(start: number, end: number, category = 'paid-spot', confidence = 0.99) {
  return { start, end, category, confidence, evidence: 'Explicit sponsorship and purchase instructions.',
    continuesBefore: false, continuesAfter: false }
}

async function processFixture({ onTestFinished }: TestContext, audio: Buffer, ...turns: ReturnType<typeof spot>[][]) {
  const dir = mkdtempSync(join(tmpdir(), 'boundary-'))
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
  const source = join(dir, 'episode.wav')
  execFileSync('ffmpeg', ['-v', 'error', ...raw, '-i', '-', source], { input: audio })
  const original = readFileSync(source)
  const clips: string[] = []
  const lengths: number[] = []
  const result = await analyzeEpisode(source, () => ({
    async request(method, params) {
      if (method !== 'turn/start') return sessionReply(method, String(clips.length))
      const { input, threadId } = params as { input: { path: string }[], threadId: string }
      expect(threadId).toBe(String(clips.length))
      clips.push(input[1].path)
      const pcm = execFileSync('ffmpeg', ['-v', 'error', '-i', input[1].path, ...raw, '-'], { maxBuffer: 8_000_000 })
      lengths.push(pcm.length / bytes(1))
      return { turn: { id: 'response' } }
    },
    async readTurn() { return JSON.stringify({ complete: true, candidates: turns.shift() }) },
    close() {},
  }))
  expect(readFileSync(source).equals(original)).toBe(true)
  expect(clips.some(path => existsSync(path))).toBe(false)
  return { ...result, lengths, source }
}

mediaTest('a shorter listen corrects both imprecise sponsor edges and the rendered skip retains both markers', async ctx => {
  const before = tone(9.8, 410)
  const after = tone(15.8, 620)
  const audio = Buffer.concat([before, tone(0.4), tone(3.6, 1000), tone(0.4), after])
  const result = await processFixture(ctx, audio,
    [spot(9.5, 14.5, 'sponsor-read')], [spot(4.95, 9.05, 'sponsor-read')])
  expect(result.lengths).toEqual([30, 14])
  expect(result.intervals).toHaveLength(1)
  const [cut] = result.intervals
  expect(cut.start).toBeCloseTo(10, 2)
  expect(cut.end).toBeCloseTo(14, 2)
  const played = render(result.source, result.duration, result.intervals)
  expect(played.subarray(0, before.length).equals(before)).toBe(true)
  expect(played.subarray(-after.length).equals(after)).toBe(true)
  expect(played.subarray(before.length, -after.length).every(sample => sample === 0)).toBe(true)
})

mediaTest('opening and closing ads use exact source limits and never shorten the timeline for the second cut', async ctx => {
  const marker = tone(11.6, 420)
  const audio = Buffer.concat([tone(3.8, 700), tone(0.4), marker, tone(0.4), tone(3.8, 880)])
  const result = await processFixture(ctx, audio,
    [spot(0, 4), spot(16, 20)], [spot(0, 4)], [spot(4, 8)])
  expect(result.intervals).toHaveLength(2)
  expect(result.intervals[0].start).toBe(0)
  expect(result.intervals[0].end).toBeCloseTo(4, 2)
  expect(result.intervals[1].start).toBeCloseTo(16, 2)
  expect(result.intervals[1].end).toBe(20)
  const played = render(result.source, result.duration, result.intervals)
  expect(played.includes(marker)).toBe(true)
  expect(played.length / bytes(1)).toBeCloseTo(12, 2)
})

mediaTest('only a confident standalone ad on both listens survives, even with clean pauses', async ctx => {
  const block = Buffer.concat([tone(0.2), tone(3.6, 870), tone(0.2)])
  const audio = Buffer.concat(Array.from({ length: 6 }, () => Buffer.concat([tone(6, 540), block])))
  const result = await processFixture(ctx, audio, [
    spot(6, 10), spot(16, 20), spot(26, 30), spot(36, 40), spot(46, 50), spot(56, 60, 'sponsor-read', 0.6),
  ], [], [spot(4, 8, 'editorial')], [spot(4, 8, 'sponsor-read')],
  [spot(4, 8, 'paid-spot', 0.6)], [spot(4, 5.5), spot(5.5, 6, 'editorial'), spot(6, 8)])
  expect(result.intervals).toEqual([])
})

mediaTest('joins touching spots across music but renders a short intervening marker exactly once', async ctx => {
  const marker = tone(0.2, 420)
  const audio = Buffer.concat([tone(5.8, 880), tone(0.4), marker, tone(0.4), tone(5.8, 770)])
  const result = await processFixture(ctx, audio,
    [spot(0, 3), spot(3, 6), spot(6.6, 12.6)],
    [spot(0, 3), spot(3, 6)], [spot(0, 3), spot(3, 6)], [spot(4.6, 10.6)])
  expect(result.intervals).toHaveLength(2)
  expect(result.intervals[0].start).toBe(0)
  expect(result.intervals[0].end).toBeCloseTo(6, 2)
  expect(result.intervals[1].start).toBeCloseTo(6.6, 2)
  expect(result.intervals[1].end).toBe(12.6)
  const played = render(result.source, result.duration, result.intervals)
  expect(played.includes(marker)).toBe(true)
  expect(played.length / bytes(1)).toBeCloseTo(0.6, 2)
})

mediaTest('leaves continuous music, noisy transitions and competing pauses audible', async ctx => {
  const music = tone(10, 440)
  const noise = Buffer.alloc(bytes(0.4))
  for (let i = 0; i < noise.length; i += 2) noise.writeInt16LE((i * 3727 % 3001) - 1500, i)
  const noisy = Buffer.concat([tone(2.8, 710), noise, tone(3.6, 460), tone(0.4), tone(2.8, 610)])
  // Two pauses around a short word. Neither model localized the word.
  const unclear = Buffer.concat([tone(2.6, 300), tone(0.2), tone(0.2, 620), tone(0.2),
    tone(3.6, 440), tone(0.4), tone(2.8, 620)])
  const result = await processFixture(ctx, Buffer.concat([music, noisy, unclear]),
    [spot(3, 7), spot(13, 17), spot(22.7, 27)], [spot(3, 7)], [spot(4, 8)], [spot(4.7, 9)])
  expect(result.intervals).toEqual([])
})

const hasFlite = spawnSync('ffmpeg', ['-hide_banner', '-filters'], { encoding: 'utf8' }).stdout?.includes(' flite ')
test.skipIf(!hasFlite)('a long read needs consistent shorter clips and preserves synthesized words in order', async ctx => {
  const speech = (word: string) => execFileSync('ffmpeg', [
    '-v', 'error', '-f', 'lavfi', '-i', 'flite=text=' + word, ...raw, '-',
  ])
  const before = speech('before')
  const after = speech('after')
  const left = tone(9.8, 220)
  const right = tone(9.8, 330)
  before.copy(left, left.length - before.length)
  after.copy(right)
  const audio = Buffer.concat([left, tone(0.4), tone(39.6, 880), tone(0.4), right])
  const first = { ...spot(4, 28), continuesAfter: true }
  const last = { ...spot(0, 24), continuesBefore: true }
  const result = await processFixture(ctx, audio, [spot(10, 50)], [first], [last])
  expect(result.lengths).toEqual([60, 28, 28])
  expect(result.intervals).toHaveLength(1)
  const played = render(result.source, result.duration, result.intervals)
  expect(played.subarray(0, left.length).equals(left)).toBe(true)
  expect(played.subarray(-right.length).equals(right)).toBe(true)
  expect(played.subarray(left.length, -right.length).every(sample => sample === 0)).toBe(true)
})

mediaTest('never skips the entire recording even when every reported spot touches', async ctx => {
  const result = await processFixture(ctx, tone(12, 330),
    [spot(0, 6), spot(6, 12)], [spot(0, 6)], [spot(4, 10)])
  expect(result.intervals).toEqual([])
})

mediaTest('a disclosure identified in an overlapping recheck vetoes a neighboring skip', async ctx => {
  const audio = Buffer.concat([tone(3.8, 420), tone(0.4), tone(3.6, 540), tone(0.4), tone(3.8, 660)])
  const result = await processFixture(ctx, audio,
    [spot(0, 4), spot(4, 8)], [spot(0, 4), spot(4, 5, 'editorial')], [spot(2, 6)])
  expect(result.intervals).toHaveLength(1)
  expect(result.intervals[0].end).toBeCloseTo(4, 2)
})

mediaTest('short episodes also get a focused clip and a partial response cannot authorize a skip', async ctx => {
  const audio = Buffer.concat([tone(1.8, 440), tone(0.4), tone(3.6, 550), tone(0.4), tone(1.8, 660)])
  const result = await processFixture(ctx, audio,
    [spot(2, 6)], [{ ...spot(0, 5), continuesBefore: true }])
  expect(result.lengths).toEqual([8, 6])
  expect(result.intervals).toEqual([])
})

mediaTest('a silent waveform has no transition to support a predicted read', async ctx => {
  const result = await processFixture(ctx, tone(20), [spot(7, 13)], [spot(4, 10)])
  expect(result.intervals).toEqual([])
})

mediaTest('fractional edges join only across verified silence with no protected material', async ctx => {
  for (const kind of ['quiet', 'word', 'disclosure']) {
    const gap = kind === 'word' ? tone(0.1, 330) : tone(0.1)
    const audio = Buffer.concat([tone(2.8, 820), tone(0.15), gap, tone(0.15), tone(2.6, 730), tone(0.4), tone(5.8, 420)])
    const ads = [spot(0, 2.95), spot(3.05, 6)]
    const first = kind === 'disclosure' ? [ads[0], spot(2.95, 3.05, 'editorial'), ads[1]] : ads
    const result = await processFixture(ctx, audio, first, ads, ads)
    if (kind === 'quiet') expect(result.intervals).toEqual([{ start: 0, end: 6 }])
    else {
      expect(result.intervals.some(cut => cut.start < 3.05 && cut.end > 2.95)).toBe(false)
      if (kind === 'word') expect(render(result.source, result.duration, result.intervals).includes(gap)).toBe(true)
    }
  }
})

mediaTest('one quiet run can join neighboring spots with room tone unless the gap is protected', async ctx => {
  for (const [width, level, protectedGap] of [[0.1, 1, false], [0.2, 32, false], [0.2, 32, true]] as const) {
    const gap = tone(width)
    for (let i = 0; i < gap.length; i += 2) gap.writeInt16LE(i % 4 ? level : -level, i)
    const audio = Buffer.concat([tone(2.8, 820), tone(0.2), gap, tone(0.2), tone(2.6 - width, 730), tone(0.4), tone(5.8, 420)])
    const ads = [spot(0, 3), spot(3 + width, 6)]
    const first = protectedGap ? [ads[0], spot(3, 3 + width, 'editorial'), ads[1]] : ads
    const result = await processFixture(ctx, audio, first, ads, ads)
    if (protectedGap) expect(render(result.source, result.duration, result.intervals).includes(gap)).toBe(true)
    else expect(result.intervals).toEqual([{ start: 0, end: 6 }])
  }
})
