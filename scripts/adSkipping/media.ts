import type { AudioFormat } from '../../amplify/preparedAudio/format.ts'
import { execFile, spawn } from 'node:child_process'
import { once } from 'node:events'
import { createInterface } from 'node:readline'
import { pipeline } from 'node:stream/promises'
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import { promisify } from 'node:util'
import { supervise } from './child.ts'

export function recordingId(digest: string) {
  return 'sha256-' + digest
}

export async function fileDigest(path: string) {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(path)) hash.update(chunk)
  return hash.digest('hex')
}

// FFmpeg 6.1 can log a decoder error and exit 0 after decoding only a prefix.
// Keep level tags so a clean exit is insufficient, without retaining or
// logging any private paths or publisher metadata. Xing mismatch is a warning.
const ffmpegFlags = ['-nostdin', '-v', 'level+warning', '-xerror']
const failedDecode = /\[(?:error|fatal|panic)\]|error (?:submitting|processing) packet|filesize and duration do not match/i

async function execute(program: string, args: string[], signal?: AbortSignal) {
  signal?.throwIfAborted()
  const task = promisify(execFile)(program, args)
  const { closed } = supervise(task.child, signal)
  try {
    return await task
  } finally {
    await closed
  }
}

export async function ffmpeg(args: string[], signal?: AbortSignal) {
  try {
    const { stderr } = await execute('ffmpeg', [...ffmpegFlags, ...args], signal)
    if (failedDecode.test(stderr)) throw new Error()
  } catch {
    throw new Error('FFmpeg failed or detected a truncated recording')
  }
}

export const safeInputFlags = ['-protocol_whitelist', 'file', '-format_whitelist', 'mp3,wav,mov']
const sampleRate = 16000
export const pcm = ['-f', 's16le', '-ar', String(sampleRate), '-ac', '1']

// The detector and output verifier share a clock, independent of container
// duration, encoder padding and timestamps on variable-bitrate packets.
export async function decodeRecording(source: string, decoded: string, signal?: AbortSignal) {
  await ffmpeg([...safeInputFlags, '-err_detect', 'explode', '-i', source, '-map', '0:a:0', ...pcm, decoded], signal)
  return (await stat(decoded)).size / (sampleRate * 2)
}

// MPEG-1 Layer III rates allow the player to seek by verified packet
// offsets. Normalize higher and lower input rates within their rate family.
export function mp3Rate(rate: number) {
  if (rate === 32_000) return rate
  return rate % 11_025 === 0 ? 44_100 : 48_000
}

// Generate detector clips from the same continuous sample clock as the edit.
// Directly resampling each changing layout to 16 kHz can lose a few milliseconds
// of filter delay at every splice, moving later words relative to the edit.
export async function decodeForAnalysis(source: string, decoded: string, format: AudioFormat, signal?: AbortSignal) {
  const input = await probeRecording(source, signal)
  if (format === 'WAV' && !input.chapters.length) return decodeRecording(source, decoded, signal)
  await fromPCM(source, mp3Rate(input.rate), 1, ['-map', '0:a:0', ...pcm, decoded], signal)
  return (await stat(decoded)).size / (sampleRate * 2)
}

export interface Chapter {
  start_time: string
  end_time: string
  tags?: { title?: string }
}

export async function probeRecording(path: string, signal?: AbortSignal) {
  const { stdout } = await execute('ffprobe', ['-v', 'error', ...safeInputFlags, '-select_streams', 'a:0',
    '-show_entries', 'stream=sample_rate,channels,codec_name,bit_rate:chapter=start_time,end_time:chapter_tags=title',
    '-of', 'json', '-i', path], signal)
  const { streams, chapters } = JSON.parse(stdout) as {
    streams: { sample_rate: string, channels: number, codec_name: string, bit_rate?: string }[]
    chapters: Chapter[]
  }
  const { sample_rate, channels, codec_name, bit_rate } = streams[0]
  const rate = Number(sample_rate)
  if (!Number.isSafeInteger(rate) || rate <= 0 || ![1, 2].includes(channels)) throw new Error('Unsupported recording')
  return { rate, channels, codec: codec_name, kbps: Math.round(Number(bit_rate) / 1000) || 0, chapters }
}

// A feed can prepend a mono ad to a stereo show. The stream header then
// describes the ad. Read only channel counts, with bounded memory even for
// multi-hour recordings, so the rest of the show keeps both channels.
export async function renderChannels(path: string, channels: number, signal?: AbortSignal) {
  if (channels === 2) return channels
  const frames = spawn('ffprobe', ['-v', 'error', ...safeInputFlags, '-select_streams', 'a:0',
    '-show_entries', 'frame=channels', '-of', 'csv=p=0', '-i', path], { stdio: ['ignore', 'pipe', 'ignore'] })
  let widest = channels
  const lines = createInterface({ input: frames.stdout })
  lines.on('line', line => {
    const count = Number(line.split(',', 1)[0])
    if (Number.isSafeInteger(count)) widest = Math.max(widest, count)
  })
  const { closed } = supervise(frames, signal)
  const [code] = await once(frames, 'close').catch(async error => { await closed; throw error })
  if (code !== 0 || widest > 2) throw new Error('Unsupported recording')
  return widest
}

// FFmpeg rebuilds a filter graph if a stitched file changes channel layout
// or rate. A separate decoder feeds one continuous, fixed-format stream to
// atrim so its sample counters never restart. The pipe bounds temporary space.
export async function fromPCM(source: string, rate: number, channels: number, output: string[], signal?: AbortSignal) {
  signal?.throwIfAborted()
  const raw = ['-f', 'f32le', '-ar', String(rate), '-ac', String(channels)]
  const decoder = spawn('ffmpeg', [...ffmpegFlags, ...safeInputFlags, '-err_detect', 'explode', '-i', source,
    '-map', '0:a:0', ...raw, 'pipe:1'], { stdio: ['ignore', 'pipe', 'pipe'] })
  const encoder = spawn('ffmpeg', [...ffmpegFlags, ...raw, '-i', 'pipe:0', ...output], { stdio: ['pipe', 'ignore', 'pipe'] })
  const children = [supervise(decoder, signal), supervise(encoder, signal)]
  let truncated = false
  for (const input of [decoder.stderr, encoder.stderr]) {
    createInterface({ input }).on('line', line => { if (failedDecode.test(line)) truncated = true })
  }
  try {
    const [[read], [written]] = await Promise.all([
      once(decoder, 'close'), once(encoder, 'close'), pipeline(decoder.stdout, encoder.stdin),
    ])
    if (read !== 0 || written !== 0 || truncated) throw new Error('Incomplete edit')
  } catch {
    for (const child of children) child.stop()
    throw new Error('Could not render the recording')
  } finally {
    await Promise.all(children.map(child => child.closed))
  }
}
