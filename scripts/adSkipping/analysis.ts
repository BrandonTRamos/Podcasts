import { connectCodex } from './appServer.ts'
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { copyFile, mkdtemp, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { analyzeClip, preflight, startThread, type Server } from './astra.ts'
import { analyzeWindows } from './candidates.ts'

async function ffmpeg(...args: string[]) {
  try {
    const { stderr } = await promisify(execFile)('ffmpeg', ['-nostdin', '-v', 'warning', '-xerror', ...args])
    // The MP3 demuxer only warns on a Xing size mismatch, even with -xerror.
    if (/filesize and duration do not match/i.test(stderr)) throw new Error()
  } catch {
    throw new Error('FFmpeg failed or detected a truncated recording')
  }
}

// Decode once to a sample-addressable timeline. Do not trust container duration
// or repeated seeks into variable-bitrate media.
const pcm = ['-f', 's16le', '-ar', '16000', '-ac', '1']
const bytesPerSecond = 32000

async function analyzeSource(path: string, dir: string, server: Server, firstThread: string) {
  const source = join(dir, 'source')
  await copyFile(path, source)
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(source)) hash.update(chunk)
  const sha256 = hash.digest('hex')

  const decoded = join(dir, 'decoded.pcm')
  await ffmpeg('-protocol_whitelist', 'file', '-format_whitelist', 'mp3,wav,mov,ogg,flac,aac,matroska',
    '-err_detect', 'explode', '-i', source, '-map', '0:a:0', ...pcm, decoded)
  const duration = (await stat(decoded)).size / bytesPerSecond
  const candidates = await analyzeWindows(duration, async window => {
    const clip = join(dir, window.start + '.mp3')
    await ffmpeg(...pcm, '-ss', String(window.start), '-i', decoded, '-t', String(window.duration),
      '-map_metadata', '-1', '-c:a', 'libmp3lame', '-b:a', '48k', clip)
    const thread = window.start === 0 ? firstThread : await startThread(server)
    return analyzeClip(server, thread, clip, window.duration)
  })
  return { recordingId: 'sha256-' + sha256, sha256, duration, analysisVersion: 'astra-6.3-v1', candidates }
}

export async function analyzeEpisode(path: string, connect: () => Server | Promise<Server> = connectCodex) {
  const server = await connect()
  try {
    const firstThread = await preflight(server)
    const dir = await mkdtemp(join(tmpdir(), 'tincan-analysis-'))
    try {
      return await analyzeSource(path, dir, server, firstThread)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  } finally {
    server.close()
  }
}
