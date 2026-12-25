import { recordingHeader } from '../../amplify/preparedAudio/format.ts'
import { connectCodex } from './appServer.ts'
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { copyFile, mkdtemp, open, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { analyzeClip, preflight, startThread, type Server } from './astra.ts'
import { boundaryCounts, bytesPerSecond, refineIntervals, sampleRate } from './boundaries.ts'
import { analyzeWindows, type Interval, type Window } from './candidates.ts'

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
const pcm = ['-f', 's16le', '-ar', String(sampleRate), '-ac', '1']

export class InvalidSource extends Error {}

// FFmpeg tolerates small shortfalls in the MP3 Xing/Info byte count.
// It counts from the first MPEG frame, after any ID3v2 tag, not from byte zero.
async function sourceFormat(path: string) {
  const file = await open(path, 'r')
  try {
    const { format, offset, header } = await recordingHeader(async position => {
      const block = Buffer.alloc(4096)
      const { bytesRead } = await file.read(block, 0, block.length, position)
      return block.subarray(0, bytesRead)
    }).catch(() => { throw new InvalidSource('Unsupported audio format') })
    if (format !== 'MP3' || header.length < 64) return format
    // Side information size depends on MPEG version and mono vs stereo.
    const mono = (header[3] & 0xc0) === 0xc0
    const tag = 4 + ((header[1] & 0x18) === 0x18 ? (mono ? 17 : 32) : (mono ? 9 : 17))
    if (!['Xing', 'Info'].includes(header.toString('ascii', tag, tag + 4))) return format
    const flags = header.readUInt32BE(tag + 4)
    if (!(flags & 2)) return format
    const bytes = header.readUInt32BE(tag + (flags & 1 ? 12 : 8))
    if (offset + bytes > (await file.stat()).size) throw new InvalidSource('Truncated MP3 recording')
    return format
  } finally {
    await file.close()
  }
}

type Check = (seconds: number) => Promise<void>

async function analyzeSource(path: string, dir: string, server: Server, firstThread: string, beforeClip?: Check) {
  const source = join(dir, 'source')
  await copyFile(path, source)
  const format = await sourceFormat(source)
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(source)) hash.update(chunk)
  const sha256 = hash.digest('hex')

  const decoded = join(dir, 'decoded.pcm')
  await ffmpeg('-protocol_whitelist', 'file', '-format_whitelist', 'mp3,wav,mov',
    '-err_detect', 'explode', '-i', source, '-map', '0:a:0', ...pcm, decoded).catch(() => {
    throw new InvalidSource('Invalid or truncated recording')
  })
  const duration = (await stat(decoded)).size / bytesPerSecond
  if (!duration) throw new InvalidSource('Empty recording')
  let clipIndex = 0
  async function read(window: Window) {
    const clip = join(dir, clipIndex++ + '.mp3')
    await ffmpeg(...pcm, '-ss', String(window.start), '-i', decoded, '-t', String(window.duration),
      '-map_metadata', '-1', '-c:a', 'libmp3lame', '-b:a', '48k', clip)
    const thread = clipIndex === 1 ? firstThread : await startThread(server)
    await beforeClip?.(window.duration)
    return analyzeClip(server, thread, clip, window.duration)
  }
  const protectedAudio: Interval[] = []
  const candidates = await analyzeWindows(duration, read, protectedAudio)
  const boundaries = boundaryCounts()
  const intervals = await refineIntervals(decoded, duration, candidates, read, protectedAudio, boundaries)
  return { recordingId: 'sha256-' + sha256, sha256, duration, format, analysisVersion: 'astra-6.3-v4',
    candidates, intervals, boundaries }
}

export async function analyzeEpisode(
  path: string | (() => Promise<string>), connect: () => Server | Promise<Server> = connectCodex, beforeClip?: Check,
  workspace = tmpdir(),
) {
  const server = await connect()
  try {
    const firstThread = await preflight(server)
    const dir = await mkdtemp(join(workspace, 'tincan-analysis-'))
    try {
      const source = typeof path === 'string' ? path : await path()
      return await analyzeSource(source, dir, server, firstThread, beforeClip)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  } finally {
    server.close()
  }
}
