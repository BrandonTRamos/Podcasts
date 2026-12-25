import { connectCodex } from './appServer.ts'
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { copyFile, mkdtemp, open, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { analyzeClip, preflight, startThread, type Server } from './astra.ts'
import { bytesPerSecond, refineIntervals, sampleRate } from './boundaries.ts'
import { analyzeWindows, type Window } from './candidates.ts'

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
async function checkMp3Size(path: string) {
  const file = await open(path, 'r')
  try {
    const header = Buffer.alloc(64)
    await file.read(header, 0, header.length, 0)
    let offset = 0
    if (header.toString('ascii', 0, 3) === 'ID3') {
      for (const byte of header.subarray(6, 10)) offset = offset * 128 + (byte & 127)
      offset += 10
      header.fill(0)
      await file.read(header, 0, header.length, offset)
    }
    if (header[0] !== 255 || (header[1] & 0xe6) !== 0xe2) return
    // Side information size depends on MPEG version and mono vs stereo.
    const mono = (header[3] & 0xc0) === 0xc0
    const tag = 4 + ((header[1] & 0x18) === 0x18 ? (mono ? 17 : 32) : (mono ? 9 : 17))
    if (!['Xing', 'Info'].includes(header.toString('ascii', tag, tag + 4))) return
    const flags = header.readUInt32BE(tag + 4)
    if (!(flags & 2)) return
    const bytes = header.readUInt32BE(tag + (flags & 1 ? 12 : 8))
    if (offset + bytes > (await file.stat()).size) throw new InvalidSource('Truncated MP3 recording')
  } finally {
    await file.close()
  }
}

type Check = (seconds: number) => Promise<void>

async function analyzeSource(path: string, dir: string, server: Server, firstThread: string, beforeClip?: Check) {
  const source = join(dir, 'source')
  await copyFile(path, source)
  await checkMp3Size(source)
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(source)) hash.update(chunk)
  const sha256 = hash.digest('hex')

  const decoded = join(dir, 'decoded.pcm')
  await ffmpeg('-protocol_whitelist', 'file', '-format_whitelist', 'mp3,wav,mov,ogg,flac,aac,matroska',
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
  const protectedAudio: { start: number, end: number }[] = []
  const candidates = await analyzeWindows(duration, read, protectedAudio)
  const intervals = await refineIntervals(decoded, duration, candidates, read, protectedAudio)
  return { recordingId: 'sha256-' + sha256, sha256, duration, analysisVersion: 'astra-6.3-v3', candidates, intervals }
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
