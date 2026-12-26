import { execFileSync, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, vi, type TestContext } from 'vitest'
import { decodeForAnalysis } from './media.ts'
import { renderEpisode } from './render.ts'

vi.setConfig({ testTimeout: 30_000 })
const mediaTest = test.skipIf(['ffmpeg', 'ffprobe'].some(name => spawnSync(name, ['-version']).status !== 0))
const digest = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex')

function workspace({ onTestFinished }: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'episode-render-'))
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

function decoded(path: string, ...args: string[]) {
  return execFileSync('ffmpeg', ['-v', 'error', '-i', path, '-map', '0:a:0', ...args, '-f', 's16le', '-'])
}

mediaTest('edits full-rate stereo samples exactly at opening, interior and trailing cuts', async ctx => {
  const dir = workspace(ctx)
  const path = join(dir, 'source.wav')
  const frames = 48_000
  const pcm = Buffer.alloc(4 * frames)
  for (let i = 0; i < frames; i++) {
    pcm.writeInt16LE(i - 24_000, 4 * i)
    pcm.writeInt16LE(24_000 - i, 4 * i + 2)
  }
  execFileSync('ffmpeg', ['-v', 'error', '-f', 's16le', '-ar', '48000', '-ac', '2', '-i', '-', path], { input: pcm })
  const sha256 = digest(readFileSync(path))
  const result = await renderEpisode(path, {
    format: 'WAV', duration: 1, sha256,
    intervals: [{ start: 0, end: 0.1 }, { start: 0.30001, end: 0.60001 }, { start: 0.8, end: 1 }],
  }, dir)
  expect(readdirSync(dir)).toEqual(['source.wav'])
  expect(digest(readFileSync(path))).toBe(sha256)
  expect(result.format).toBe('WAV')
  expect(result.timeline).toEqual({
    sourceDurationSeconds: 1,
    removed: [{ start: 0, end: 0.1 }, { start: 14_401 / frames, end: 0.6 }, { start: 0.8, end: 1 }],
  })
  const expected = Buffer.concat([pcm.subarray(4 * 4800, 4 * 14_401), pcm.subarray(4 * 28_800, 4 * 38_400)])
  const edited = join(dir, 'edited.wav')
  writeFileSync(edited, result.body)
  expect(decoded(edited).equals(expected)).toBe(true)
  expect(result.recording.durationSeconds).toBeCloseTo(expected.length / 4 / frames, 3)
  expect(result.recording.digest).toBe(digest(result.body))
  expect(result.recording.recordingId).toBe('sha256-' + digest(result.body))
})

for (const format of ['M4A', 'MP3'] as const) {
  mediaTest(`retimes embedded ${format} chapters, drops a chapter fully inside an ad and validates duration`, async ctx => {
    const dir = workspace(ctx)
    const path = 'ios/App/AppTests/Fixtures/chapters.' + format.toLowerCase()
    const duration = decoded(path, '-ar', '16000', '-ac', '1').length / 32_000
    const source = { format, duration, sha256: digest(readFileSync(path)), intervals: [{ start: 1, end: 2 }] }
    const result = await renderEpisode(path, source, dir)
    expect(readdirSync(dir)).toEqual([])
    const edited = join(dir, 'edited.mp3')
    writeFileSync(edited, result.body)
    expect(result.format).toBe('MP3')
    expect(result.recording.durationSeconds).toBeCloseTo(duration - 1, 3)
    expect(result.recording.durationSeconds).toBe(decoded(edited, '-ar', '16000', '-ac', '1').length / 32_000)
    const { chapters } = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_entries',
      'chapter=start_time,end_time:chapter_tags=title', '-of', 'json', edited], { encoding: 'utf8' }))
    expect(chapters).toEqual([
      { start_time: '0.000000', end_time: '1.000000', tags: { title: 'Hello' } },
      { start_time: '1.000000', end_time: '2.000000', tags: { title: 'Goodbye' } },
    ])
  })
}

for (const [first, next, rate] of [[1, 2, 44100], [2, 1, 44100], [1, 2, 48000]]) {
  mediaTest(`keeps the right words when a stitched MP3 changes from ${first} to ${next} channels at ${rate} Hz`, async ctx => {
    const dir = workspace(ctx)
    const path = join(dir, 'stitched.mp3')
    function part(hz: number, seconds: number, channels: number, sampleRate: number) {
      return execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i',
        `sine=frequency=${hz}:duration=${seconds}:sample_rate=${sampleRate}`, '-ac', String(channels),
        '-b:a', '128k', '-write_xing', '0', '-id3v2_version', '0', '-f', 'mp3', '-'])
    }
    const bytes = Buffer.concat([
      part(260, 3, first, 44100), part(440, 3, next, rate), part(1350, 2, next, rate),
      part(440, 1, next, rate), part(880, 2, next, rate), part(330, 4, next, rate),
    ])
    writeFileSync(path, bytes)
    const duration = await decodeForAnalysis(path, join(dir, 'analysis.pcm'), 'MP3')
    const result = await renderEpisode(path, {
      format: 'MP3', sha256: digest(bytes), duration, intervals: [{ start: 6.1, end: 8.1 }],
    }, dir)
    const out = join(dir, 'out.mp3')
    writeFileSync(out, result.body)
    const audio = decoded(out, '-ar', '16000', '-ac', '1')
    expect(Math.abs(audio.length / 32_000 - (duration - 2))).toBeLessThan(0.001)
    // Duration alone also passes if a reset moves this cut three seconds late.
    function frequency(start: number) {
      const samples = audio.subarray(start * 32_000, (start + 0.5) * 32_000)
      let crossings = 0
      for (let i = 2; i < samples.length; i += 2) {
        if ((samples.readInt16LE(i - 2) >= 0) !== (samples.readInt16LE(i) >= 0)) crossings++
      }
      return crossings
    }
    for (const [at, hz] of [[1, 260], [4, 440], [6.3, 440], [7.5, 880], [10, 330]]) {
      expect(Math.abs(frequency(at) - hz)).toBeLessThan(4)
    }
    const layout = execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=channels', '-of', 'csv=p=0', out])
    expect(layout.toString().trim()).toBe('2')
  })
}

mediaTest('finishes decoding a long closing break after the last retained sample', async ctx => {
  const dir = workspace(ctx)
  const path = join(dir, 'closing.mp3')
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=d=65:r=44100', '-ac', '2', path])
  const result = await renderEpisode(path, {
    format: 'MP3', sha256: digest(readFileSync(path)), duration: 65, intervals: [{ start: 3, end: 65 }],
  }, dir)
  expect(result.recording.durationSeconds).toBe(3)
  expect(result.timeline.removed).toEqual([{ start: 3, end: 65 }])
  expect(readdirSync(dir)).toEqual(['closing.mp3'])
})

mediaTest('verified no-ad audio is byte-identical and changed audio cannot be published', async ctx => {
  const dir = workspace(ctx)
  const path = 'scripts/adSkipping/test/pilot/review.mp3'
  const bytes = readFileSync(path)
  const source = { format: 'MP3', sha256: digest(bytes), duration: 18, intervals: [] } as const
  const result = await renderEpisode(path, source, dir)
  expect(result.body.equals(bytes)).toBe(true)
  expect(result.recording.digest).toBe(source.sha256)
  expect(result.timeline).toEqual({ sourceDurationSeconds: 18, removed: [] })
  for (const intervals of [[], [{ start: 0, end: 1 }]]) {
    await expect(renderEpisode(path, { ...source, sha256: 'f'.repeat(64), intervals }, dir)).rejects.toThrow(/changed/)
  }
  expect(readdirSync(dir)).toEqual([])
})

mediaTest('rejects empty edits, invalid bounds and an unexpected decoded duration, cleaning up after failures', async ctx => {
  const dir = workspace(ctx)
  const path = 'scripts/adSkipping/test/pilot/spots.mp3'
  const source = { format: 'MP3', sha256: digest(readFileSync(path)), duration: 18 } as const
  for (const intervals of [
    [{ start: 0, end: 18 }], [{ start: 4, end: 3 }], [{ start: 4, end: 19 }],
    [{ start: 1, end: 5 }, { start: 4, end: 6 }], [{ start: NaN, end: 2 }],
  ]) {
    await expect(renderEpisode(path, { ...source, intervals }, dir)).rejects.toThrow()
  }
  await expect(renderEpisode(path, { ...source, duration: 19, intervals: [{ start: 0, end: 1 }] }, dir))
    .rejects.toThrow(/duration/)
  expect(readdirSync(dir)).toEqual([])
})
