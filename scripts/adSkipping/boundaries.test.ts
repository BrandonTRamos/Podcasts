import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, type TestContext, vi } from 'vitest'
import { analyzeEpisode } from './analysis.ts'
import { selectIntervals } from './candidates.ts'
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
      const pcm = execFileSync('ffmpeg', ['-v', 'error', '-i', input[1].path, ...raw, '-'], { maxBuffer: 16_000_000 })
      lengths.push(pcm.length / bytes(1))
      return { turn: { id: 'response' } }
    },
    async readTurn() { return JSON.stringify({ complete: true, candidates: turns.shift() }) },
    close() {},
  }), undefined, dir, { concurrency: 1 })
  expect(readFileSync(source).equals(original)).toBe(true)
  expect(clips.some(path => existsSync(path))).toBe(false)
  return { ...result, lengths, source }
}

mediaTest('a single pass skips both ad types at 90% over continuous music and preserves the rest', async ctx => {
  const audio = tone(30, 440)
  const result = await processFixture(ctx, audio, [
    spot(0, 4, 'paid-spot', 0.9), spot(4, 8, 'editorial'), spot(10, 14, 'sponsor-read', 0.89999),
    spot(14, 20, 'sponsor-read', 0.9), spot(26, 30),
  ])
  expect(result.lengths).toEqual([30])
  expect(result.analysisVersion).toBe('astra-6.3-v8')
  expect(result.intervals).toEqual([{ start: 0, end: 4 }, { start: 14, end: 20 }, { start: 26, end: 30 }])
  const played = render(result.source, result.duration, result.intervals)
  expect(played.equals(Buffer.concat([
    audio.subarray(bytes(4), bytes(14)), audio.subarray(bytes(20), bytes(26)),
  ]))).toBe(true)
})

mediaTest('joins close spots while preserving a short editorial marker exactly once', async ctx => {
  const marker = tone(0.2, 420)
  const silence = tone(0.1)
  const audio = Buffer.concat([tone(6, 880), silence, tone(4, 770), marker, tone(2, 330)])
  const result = await processFixture(ctx, audio, [
    spot(0, 3), spot(3, 6), spot(6.1, 10.1), spot(10.15, 10.2, 'editorial'), spot(10.3, 12.3),
  ])
  expect(result.intervals).toEqual([{ start: 0, end: 10.1 }, { start: 10.3, end: 12.3 }])
  const played = render(result.source, result.duration, result.intervals)
  expect(played.equals(marker)).toBe(true)
  const reviewed = selectIntervals(result.duration, result.candidates)
  expect(reviewed).toEqual(result.intervals)
  expect(render(result.source, result.duration, reviewed).equals(marker)).toBe(true)
})

const hasFlite = spawnSync('ffmpeg', ['-hide_banner', '-filters'], { encoding: 'utf8' }).stdout?.includes(' flite ')
const speech = (words: string) => execFileSync('ffmpeg', [
  '-v', 'error', '-f', 'lavfi', '-i', 'flite=text=' + words, ...raw, '-',
])

test.skipIf(!hasFlite)('skips a scripted whole spot cut during its terms and retains unrelated disclosures and weak reads', async ctx => {
  function line(words: string) {
    const block = tone(5, 330)
    const voice = speech(words)
    expect(voice.length).toBeLessThan(block.length)
    voice.copy(block)
    return block
  }
  const program = tone(430, 440)
  const intro = line('Our sponsor Blue offers a free trial.')
  const terms = line('New members only. Fees apply after the trial.')
  const close = line('Sign up for Blue today.')
  const editorial = line('This program does not provide legal advice.')
  const weak = line('I think Green might have a sale.')
  const next = line('Buy Gold today.')
  // Both clip edges (440 and 480 s) fall inside the same 435–485 s disclosure.
  const audio = Buffer.concat([program, intro, ...Array<Buffer>(10).fill(terms), close, editorial, weak, next])
  const result = await processFixture(ctx, audio, [
    { ...spot(430, 480, 'sponsor-read', 0.9), continuesAfter: true },
  ], [
    { ...spot(0, 50), continuesBefore: true },
    spot(50, 55, 'editorial'), spot(55, 60, 'sponsor-read', 0.899), spot(60, 65),
  ])
  expect(result.lengths).toEqual([480, 65])
  expect(result.intervals).toEqual([{ start: 430, end: 490 }, { start: 500, end: 505 }])
  const played = render(result.source, result.duration, result.intervals)
  expect(played.equals(Buffer.concat([program, editorial, weak]))).toBe(true)
})

test.skipIf(!hasFlite)('a single long read preserves synthesized words in order', async ctx => {
  const before = speech('before')
  const after = speech('after')
  const left = tone(9.8, 220)
  const right = tone(9.8, 330)
  before.copy(left, left.length - before.length)
  after.copy(right)
  const audio = Buffer.concat([left, tone(0.4), tone(39.6, 880), tone(0.4), right])
  const result = await processFixture(ctx, audio, [spot(10, 50)])
  expect(result.lengths).toEqual([60])
  expect(result.intervals).toHaveLength(1)
  const played = render(result.source, result.duration, result.intervals)
  expect(played.subarray(0, left.length).equals(left)).toBe(true)
  expect(played.subarray(-right.length).equals(right)).toBe(true)
  expect(played.subarray(left.length, -right.length).every(sample => sample === 0)).toBe(true)
})
