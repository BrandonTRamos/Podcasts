import { recordingHeader } from '../../amplify/preparedAudio/format.ts'
import { connectCodex } from './appServer.ts'
import { copyFile, mkdtemp, open, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Server } from './astra.ts'
import { runClips, type ClipOptions } from './clipWorkers.ts'
import { analysisVersion, analysisWindows, selectIntervals } from './candidates.ts'
import { decodeForAnalysis, ffmpeg, fileDigest, pcm, recordingId } from './media.ts'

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

async function decode(path: string, dir: string, signal: AbortSignal) {
  signal.throwIfAborted()
  const source = join(dir, 'source')
  await copyFile(path, source)
  const format = await sourceFormat(source)
  const sha256 = await fileDigest(source)

  const decoded = join(dir, 'decoded.pcm')
  const duration = await decodeForAnalysis(source, decoded, format, signal).catch(() => {
    signal.throwIfAborted()
    throw new InvalidSource('Invalid or truncated recording')
  })
  if (!duration) throw new InvalidSource('Empty recording')
  return { sha256, duration, format, decoded }
}

export async function analyzeEpisode(
  path: string | (() => Promise<string>),
  connect: (signal: AbortSignal) => Server | Promise<Server> = signal => connectCodex(undefined, signal),
  beforeClip?: Check, workspace = tmpdir(), options: ClipOptions = {},
) {
  const dir = await mkdtemp(join(workspace, 'tincan-analysis-'))
  try {
    let source: Awaited<ReturnType<typeof decode>>
    const candidates = await runClips(async signal => {
      source = await decode(typeof path === 'string' ? path : await path(), dir, signal)
      return analysisWindows(source.duration)
    }, async (window, index, signal) => {
      const clip = join(dir, index + '.mp3')
      await ffmpeg([...pcm, '-ss', String(window.start), '-i', source.decoded, '-t', String(window.duration),
        '-map_metadata', '-1', '-c:a', 'libmp3lame', '-b:a', '48k', clip], signal)
      return clip
    }, connect, beforeClip, options)
    const { sha256, duration, format } = source!
    const intervals = selectIntervals(duration, candidates)
    return { recordingId: recordingId(sha256), sha256, duration, format, analysisVersion, candidates, intervals }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}
