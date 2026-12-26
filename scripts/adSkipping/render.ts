import { createHash } from 'node:crypto'
import { copyFile, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { AudioFormat } from '../../amplify/preparedAudio/format.ts'
import { cleanIntervals, cleanTimeline, type Interval } from '../../amplify/preparedAudio/timeline.ts'
import { decodeRecording, fromPCM, ffmpeg, fileDigest, mp3Rate, probeRecording, recordingId, renderChannels, safeInputFlags, type Chapter } from './media.ts'

interface Analysis {
  sha256: string
  duration: number
  format: AudioFormat
  intervals: readonly Interval[]
}

// Split a single continuous decode. Using [0:a] once per trim instead
// would queue entire copies of long episodes while concat drains its inputs.
function plan({ duration, intervals }: Analysis, rate: number) {
  const kept: { start: number, end?: number }[] = []
  const removed: Interval[] = []
  let position = 0
  const cuts = cleanIntervals(intervals, duration)
  if (!cuts) throw new Error('Invalid cut')
  for (const { start, end } of cuts) {
    // Round into the ad. At EOF the detector's clock can differ from the last
    // native frame by one 16 kHz sample, so close against the verified end.
    const first = Math.ceil(start * rate)
    const after = Math.floor(end * rate)
    if (after <= first) throw new Error('Empty cut')
    if (first > position) kept.push({ start: position, end: first })
    removed.push({ start: first / rate, end: end === duration ? duration : after / rate })
    position = after
  }
  if (cuts.at(-1)?.end !== duration) kept.push({ start: position })
  if (!kept.length) throw new Error('Empty edit')
  const split = kept.map((_, i) => '[i' + i + ']').join('')
  const trims = kept.map(({ start, end }, i) =>
    '[i' + i + ']atrim=start_sample=' + start + (end === undefined ? '' : ':end_sample=' + end)
    + ',asetpts=N/SR/TB[a' + i + ']')
  const concat = kept.map((_, i) => '[a' + i + ']').join('')
  const filter = '[0:a:0]asplit=' + kept.length + split + ';' + trims.join(';') + ';'
    + concat + 'concat=n=' + kept.length + ':v=0:a=1[out]'
  return { removed, filter }
}

function chapterMetadata(chapters: Chapter[], duration: number, removed: Interval[]) {
  function milliseconds(value: string) {
    const at = Math.min(duration, Math.max(0, Number(value)))
    const absent = removed.reduce((sum, { start, end }) => sum + Math.max(0, Math.min(at, end) - start), 0)
    return Math.round((at - absent) * 1000)
  }
  const lines = [';FFMETADATA1']
  let previous = -1
  for (const chapter of chapters) {
    const start = milliseconds(chapter.start_time)
    const end = milliseconds(chapter.end_time)
    if (!(start > previous && end > start)) continue
    previous = start
    lines.push('[CHAPTER]', 'TIMEBASE=1/1000', 'START=' + start, 'END=' + end)
    // Keep publisher text out of the filter expression and escape ffmetadata
    // syntax, including line breaks that could introduce another chapter.
    const title = chapter.tags?.title?.slice(0, 200).replace(/[\r\n]/g, ' ').replace(/[\\=;#]/g, '\\$&')
    if (title) lines.push('title=' + title)
  }
  return lines.join('\n') + '\n'
}

async function edit(path: string, analysis: Analysis, dir: string, signal?: AbortSignal) {
  // Render from exactly the bytes approved by the detector, never its low-rate
  // analysis clips or a second fetch from a dynamic publisher.
  const source = join(dir, 'source')
  await copyFile(path, source)
  if (await fileDigest(source) !== analysis.sha256) throw new Error('Recording changed after analysis')
  const input = await probeRecording(source, signal)
  const { codec, chapters } = input
  const format: AudioFormat = analysis.format === 'WAV' && !chapters.length ? 'WAV' : 'MP3'
  const rate = format === 'WAV' ? input.rate : mp3Rate(input.rate)
  const channels = analysis.format === 'WAV' ? input.channels : await renderChannels(source, input.channels, signal)
  const { removed, filter } = plan(analysis, rate)
  const metadata = join(dir, 'chapters.ffmeta')
  await writeFile(metadata, chapterMetadata(chapters, analysis.duration, removed))
  const edited = join(dir, 'edited.' + format.toLowerCase())
  // A constant rate keeps even a player without a packet index from estimating
  // byte offsets through long runs of silence. Preserve the gapless Info tag.
  // A mono intro can have a much lower bitrate than the rest of a stereo show.
  const average = analysis.format === 'MP3' ? Math.round((await stat(source)).size * 8 / analysis.duration / 1000) : 0
  const kbps = Math.min(320, Math.max(channels === 1 ? 96 : 160, input.kbps, average))
  const encoder = format === 'WAV'
    ? ['-c:a', /^pcm_(u8|s16le|s24le|s32le|f32le|f64le)$/.test(codec) ? codec : 'pcm_s24le']
    : ['-c:a', 'libmp3lame', '-b:a', kbps + 'k', '-id3v2_version', '3']
  const args = ['-f', 'ffmetadata', '-i', metadata, '-filter_complex', filter, '-map', '[out]',
    '-map_metadata', '1', '-map_chapters', '1', ...encoder, edited]
  // PCM WAV already has a single format. Keep its original integer precision.
  if (format === 'WAV') await ffmpeg([...safeInputFlags, '-err_detect', 'explode', '-i', source, ...args], signal)
  else {
    // When the last break runs to EOF, atrim finishes before the decoder.
    // Drain the remaining PCM to a null output so the pipe stays open through
    // the final packet and a real decode error still fails publication.
    if (removed.at(-1)?.end === analysis.duration) args.push('-map', '0:a:0', '-c:a', 'copy', '-f', 'null', '-')
    await fromPCM(source, rate, channels, args, signal)
  }

  const output = await probeRecording(edited, signal)
  if (output.rate !== rate || output.channels !== channels) throw new Error('Unexpected output format')
  const durationSeconds = await decodeRecording(edited, join(dir, 'decoded.pcm'), signal)
  if (!cleanTimeline({ sourceDurationSeconds: analysis.duration, removed }, durationSeconds)) {
    throw new Error('Unexpected output duration')
  }
  return { body: await readFile(edited), format, durationSeconds, removed }
}

export async function renderEpisode(path: string, analysis: Analysis, workspace: string, signal?: AbortSignal) {
  const dir = await mkdtemp(join(workspace, 'tincan-render-'))
  try {
    const { body, format, durationSeconds, removed } = analysis.intervals.length
      ? await edit(path, analysis, dir, signal)
      : { body: await readFile(path), format: analysis.format, durationSeconds: analysis.duration, removed: [] }
    const digest = createHash('sha256').update(body).digest('hex')
    if (!removed.length && digest !== analysis.sha256) throw new Error('Recording changed after analysis')
    return {
      body, format,
      recording: { recordingId: recordingId(digest), digest, durationSeconds },
      timeline: { sourceDurationSeconds: analysis.duration, removed },
    }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}
