import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { analyzeEpisode } from './analysis.ts'
import { decodeRecording } from './media.ts'
import { account, catalog, isolated as thread, model } from './test/astra.ts'
import { mediaTest } from './test/media.ts'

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
  for (const mismatch of [{ isolatedDynamicTools: false }, { model: 'other' }, { modelProvider: 'other' }, { reasoningEffort: 'low' }]) {
    await expect(analyzeEpisode('missing', () => replay(account, catalog, { ...isolated, ...mismatch })))
      .rejects.toThrow(/isolated/)
  }
})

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
      if (method === 'thread/start') {
        expect(params).toMatchObject({ model, config: { model_reasoning_effort: 'medium' } })
      }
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
        if (clips.length === 0) {
          expect(instructions).toContain('recording continues after this clip')
          expect(instructions).not.toContain('true end')
        } else {
          expect(instructions).not.toContain('for a clipped end')
          expect(instructions).toMatch(/true end.*exactly 41 and continuesAfter=false/i)
          expect(instructions).toMatch(/omit uncertain or genuinely truncated.*outro, credits, music, previews and discussion/i)
        }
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
  }), undefined, dir, { concurrency: 1 })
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

mediaTest('declines an unsupported surround recording before starting a model turn', async ({ onTestFinished }) => {
  const dir = mkdtempSync(join(tmpdir(), 'surround-'))
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
  const source = join(dir, 'episode.wav')
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'anullsrc=cl=5.1:r=48000:d=1', source])
  const server = replay(account, catalog, isolated)
  const methods: string[] = []
  await expect(analyzeEpisode(source, () => ({
    ...server, async request(method) { methods.push(method); return server.request() },
  }))).rejects.toThrow(/invalid or truncated/i)
  expect(methods).not.toContain('turn/start')
})

for (const damage of ['internal ID3 tag', 'corrupt MP3 packets', 'corrupt M4A packets']) {
  mediaTest(`a decoder that stops at ${damage} cannot authorize partial audio`, { timeout: 30_000 }, async ({ onTestFinished }) => {
    const dir = mkdtempSync(join(tmpdir(), 'partial-'))
    onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
    const source = join(dir, damage.includes('M4A') ? 'source.m4a' : 'source.mp3')
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=duration=10:sample_rate=44100',
      '-b:a', '128k', ...(source.endsWith('mp3') ? ['-write_xing', '0'] : []), source])
    const bytes = readFileSync(source)
    if (damage === 'internal ID3 tag') writeFileSync(source, Buffer.concat([bytes, bytes]))
    else {
      const at = Math.floor(bytes.length / 2)
      writeFileSync(source, bytes.fill(0, at, at + 1000))
    }
    const server = replay(account, catalog, isolated)
    const methods: string[] = []
    // FFmpeg 6.1 can exit successfully with only the prefix decoded, even with -xerror.
    await expect(analyzeEpisode(source, () => ({
      ...server, async request(method) { methods.push(method); return server.request() },
    }))).rejects.toThrow(/invalid or truncated/i)
    expect(methods).not.toContain('turn/start')
    await expect(decodeRecording(source, join(dir, 'verification.pcm'))).rejects.toThrow(/truncated/i)
  })
}

mediaTest('rejects a missing MP3 tail even when FFmpeg tolerates the small size mismatch', async ({ onTestFinished }) => {
  const dir = mkdtempSync(join(tmpdir(), 'tail-'))
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
  const source = join(dir, 'episode.mp3')
  // Xing counts from the first MPEG frame. Use a tag larger than the
  // missing tail so a check against the whole file would approve it.
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=duration=10', '-metadata', 'comment=' + 'a'.repeat(4096), source])
  const audio = readFileSync(source)
  const connect = () => ({
    ...replay(account, catalog, isolated, { turn: { id: 'response' } }),
    async readTurn() { return '{"complete":true,"candidates":[]}' },
  })
  expect((await analyzeEpisode(source, connect)).duration).toBeCloseTo(10)
  writeFileSync(source, audio.subarray(0, Math.floor(audio.length * 0.99)))
  await expect(analyzeEpisode(source, connect)).rejects.toThrow(/truncated/i)
})
