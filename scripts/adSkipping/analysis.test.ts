import { execFileSync, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { analyzeEpisode } from './analysis.ts'
import { account, catalog, isolated as thread, model } from './test/astra.ts'

const isolated = thread('one')

function replay(...responses: unknown[]) {
  return {
    async request() { return responses.shift() },
    async readTurn(): Promise<string> { throw new Error('Unexpected turn') },
    close() {},
  }
}

test('requires ChatGPT login even when the local file does not exist', async () => {
  for (const invalid of [null, { type: 'apiKey' }]) {
    await expect(analyzeEpisode('missing', () => replay({ account: invalid }))).rejects.toThrow(/ChatGPT/)
  }
})

test('checks native audio and tool isolation before touching the recording', async () => {
  const textOnly = { data: [{ model, inputModalities: ['text'] }] }
  await expect(analyzeEpisode('missing', () => replay(account, textOnly))).rejects.toThrow(/Astra.*audio/)
  for (const mismatch of [{ isolatedDynamicTools: false }, { model: 'other' }, { modelProvider: 'other' }]) {
    await expect(analyzeEpisode('missing', () => replay(account, catalog, { ...isolated, ...mismatch })))
      .rejects.toThrow(/isolated/)
  }
})

const mediaTest = test.skipIf(spawnSync('ffmpeg', ['-version']).status !== 0)

mediaTest('each temporary clip requests whole ads including attached disclosures across clipped edges', { timeout: 30_000 }, async ({ onTestFinished }) => {
  const dir = mkdtempSync(join(tmpdir(), 'synthetic-'))
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
  const source = join(dir, 'episode.wav')
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=duration=481:sample_rate=8000', source])
  const original = readFileSync(source)
  const clips: string[] = []
  const replies = replay(account, catalog, isolated, { turn: { id: 't' } }, isolated, { turn: { id: 't' } })
  const result = await analyzeEpisode(source, () => ({
    ...replies,
    async request(method, params) {
      if (method === 'turn/start') {
        const { input } = params as { input: [{ text: string }, { type: string, path: string }] }
        expect(input[0].text).not.toContain(source)
        const instructions = input[0].text.replace(/\s+/g, ' ')
        expect(instructions).toMatch(/one continuous interval.*whole ad/i)
        expect(instructions).toMatch(/include .*disclaimers.*fine print.*required terms.*safety.*legal notices/i)
        expect(instructions).toMatch(/intervening copy.*closing call to action/i)
        expect(instructions).toMatch(/cut.*disclosure.*continuesBefore.*continuesAfter/i)
        expect(instructions).toMatch(/exclude standalone legal disclosures.*editorial/i)
        expect(instructions).toMatch(/label .*non-ad material .*gap between ads as editorial/i)
        expect(instructions).not.toMatch(/never include legal disclosures/i)
        expect(input[1].type).toBe('localAudio')
        const clip = input[1].path
        clips.push(clip)
        const pcm = execFileSync('ffmpeg', ['-v', 'error', '-i', clip, '-ar', '8000', '-f', 's16le', '-'],
          { maxBuffer: 8_000_000 })
        expect(pcm.length / 16000).toBeCloseTo(clips.length === 1 ? 480 : 41, 2)
        expect(readFileSync(clip).length).toBeLessThan(pcm.length)
      }
      return replies.request()
    },
    async readTurn() { return '{"complete":true,"candidates":[]}' },
  }))
  const digest = createHash('sha256').update(original).digest('hex')
  expect(result).toEqual({
    recordingId: expect.any(String), sha256: digest, duration: 481, format: 'WAV',
    analysisVersion: expect.any(String), candidates: [], intervals: [],
  })
  expect(clips).toHaveLength(2)
  expect(clips.some(file => existsSync(file))).toBe(false)
  expect(readFileSync(source).equals(original)).toBe(true)
})

mediaTest('rejects an MP3 truncated after its duration header even when its prefix decodes', async ({ onTestFinished }) => {
  const dir = mkdtempSync(join(tmpdir(), 'truncated-'))
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
  const source = join(dir, 'episode.mp3')
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=duration=10', source])
  const audio = readFileSync(source)
  writeFileSync(source, audio.subarray(0, audio.length / 2))
  await expect(analyzeEpisode(source, () => replay(account, catalog, isolated))).rejects.toThrow(/truncated/i)
})

mediaTest('rejects a missing MP3 tail even when FFmpeg tolerates the small size mismatch', async ({ onTestFinished }) => {
  const dir = mkdtempSync(join(tmpdir(), 'tail-'))
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
  const source = join(dir, 'episode.mp3')
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=duration=10', source])
  const audio = readFileSync(source)
  const connect = () => ({
    ...replay(account, catalog, isolated, { turn: { id: 'response' } }),
    async readTurn() { return '{"complete":true,"candidates":[]}' },
  })
  expect((await analyzeEpisode(source, connect)).duration).toBeCloseTo(10)
  writeFileSync(source, audio.subarray(0, Math.floor(audio.length * 0.99)))
  await expect(analyzeEpisode(source, connect)).rejects.toThrow(/truncated/i)
})
