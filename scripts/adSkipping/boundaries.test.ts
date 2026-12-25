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

mediaTest('a single pass skips both ad types at 90% over continuous music and preserves the rest', async ctx => {
  const audio = tone(30, 440)
  const result = await processFixture(ctx, audio, [
    spot(0, 4, 'paid-spot', 0.9), spot(4, 8, 'editorial'), spot(10, 14, 'sponsor-read', 0.89999),
    spot(14, 20, 'sponsor-read', 0.9), spot(26, 30),
  ])
  expect(result.lengths).toEqual([30])
  expect(result.analysisVersion).toBe('astra-6.3-v5')
  expect(result.intervals).toEqual([{ start: 0, end: 4 }, { start: 14, end: 20 }, { start: 26, end: 30 }])
  const played = render(result.source, result.duration, result.intervals)
  expect(played.equals(Buffer.concat([
    audio.subarray(bytes(4), bytes(14)), audio.subarray(bytes(20), bytes(26)),
  ]))).toBe(true)
})

mediaTest('joins only touching spots, retaining a silent gap and a short marker exactly once', async ctx => {
  const marker = tone(0.2, 420)
  const silence = tone(0.1)
  const audio = Buffer.concat([tone(6, 880), silence, tone(4, 770), marker, tone(2, 330)])
  const result = await processFixture(ctx, audio, [
    spot(0, 3), spot(3, 6), spot(6.1, 10.1), spot(10.3, 12.3),
  ])
  expect(result.intervals).toEqual([{ start: 0, end: 6 }, { start: 6.1, end: 10.1 }, { start: 10.3, end: 12.3 }])
  const played = render(result.source, result.duration, result.intervals)
  expect(played.equals(Buffer.concat([silence, marker]))).toBe(true)
})

const hasFlite = spawnSync('ffmpeg', ['-hide_banner', '-filters'], { encoding: 'utf8' }).stdout?.includes(' flite ')
test.skipIf(!hasFlite)('a single long read preserves synthesized words in order', async ctx => {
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
  const result = await processFixture(ctx, audio, [spot(10, 50)])
  expect(result.lengths).toEqual([60])
  expect(result.intervals).toHaveLength(1)
  const played = render(result.source, result.duration, result.intervals)
  expect(played.subarray(0, left.length).equals(left)).toBe(true)
  expect(played.subarray(-right.length).equals(right)).toBe(true)
  expect(played.subarray(left.length, -right.length).every(sample => sample === 0)).toBe(true)
})
