import { open, type FileHandle } from 'node:fs/promises'
import { parseDetections, type Candidate, type Window } from './candidates.ts'

export const sampleRate = 16000
export const bytesPerSecond = sampleRate * 2
const minimumConfidence = 0.9
type Interval = Pick<Candidate, 'start' | 'end'>

// Inspect a second of FFmpeg's mono s16le waveform around the agreed edge.
// A continuous quiet run (peak below -46 dBFS for 120 ms) excludes brief
// zero crossings and transients. Keep at least 50 ms either side of a cut.
async function transition(file: FileHandle, edge: number, side: 'start' | 'end') {
  const offset = Math.max(0, Math.round((edge - 0.5) * sampleRate))
  const samples = Buffer.alloc(bytesPerSecond)
  const { bytesRead } = await file.read(samples, 0, samples.length, offset * 2)
  let found: number | undefined
  let quiet = 0
  for (let i = 0; i <= bytesRead / 2; i++) {
    if (i < bytesRead / 2 && Math.abs(samples.readInt16LE(i * 2)) < 164) {
      quiet++
      continue
    }
    if (quiet >= 0.12 * sampleRate) {
      // Require activity on the ad side and only one plausible pause.
      if (found !== undefined || (side === 'start' ? i === bytesRead / 2 : i === quiet)) return
      const from = (offset + i - quiet) / sampleRate
      const to = (offset + i) / sampleRate
      const middle = (from + to) / 2
      const cut = side === 'start' ? Math.max(edge, middle) : Math.min(edge, middle)
      if (cut < from + 0.05 || cut > to - 0.05) return
      found = cut
    }
    quiet = 0
  }
  return found
}

type ReadClip = (window: Window) => Promise<string>

// Cover even a long read with short clips, with four seconds of context on
// each side. A split read must be the same uninterrupted ad in every view.
async function recheck(ad: Candidate, duration: number, read: ReadClip, protectedAudio: Interval[]) {
  if (ad.confidence < minimumConfidence) return
  const length = ad.end - ad.start
  const parts = Math.ceil(length / 30)
  let { start, end } = ad
  for (let i = 0; i < parts; i++) {
    let offset = Math.max(0, Math.floor(ad.start + length * i / parts) - 4)
    let limit = Math.min(duration, Math.ceil(ad.start + length * (i + 1) / parts) + 4)
    if (offset === 0 && limit === duration) {
      offset = Math.floor(ad.start / 2)
      limit = Math.min(duration, Math.ceil((ad.end + duration) / 2))
      if (offset === 0 && limit === duration) return
    }
    const window = { start: offset, duration: limit - offset }
    const detections = parseDetections(await read(window), window.duration)
    for (const item of detections) {
      if (item.category === 'editorial' || item.confidence < minimumConfidence) {
        protectedAudio.push({ start: item.start + offset, end: item.end + offset })
      }
    }
    const matches = detections.filter(item => item.start + offset < ad.end && item.end + offset > ad.start)
    const check = matches[0]
    if (matches.length !== 1 || check.category !== ad.category || check.confidence < minimumConfidence
      || check.continuesBefore !== (i > 0) || check.continuesAfter !== (i < parts - 1)
      || (!check.continuesBefore && Math.abs(check.start + offset - ad.start) > 2)
      || (!check.continuesAfter && Math.abs(check.end + offset - ad.end) > 2)) return
    if (!check.continuesBefore) start = Math.max(start, check.start + offset)
    if (!check.continuesAfter) end = Math.min(end, check.end + offset)
  }
  return { start, end }
}

// Positive gaps need affirmative evidence. Require digital silence across
// every sample, including a margin for rounding, even for very short gaps.
async function silentGap(file: FileHandle, from: number, to: number, protectedAudio: Interval[]) {
  if (to <= from || to - from > 0.125 || protectedAudio.some(p => p.start < to && p.end > from)) return false
  const offset = Math.floor((from - 0.01) * sampleRate)
  if (offset < 0) return false
  const samples = Buffer.alloc((Math.ceil((to + 0.01) * sampleRate) - offset) * 2)
  const { bytesRead } = await file.read(samples, 0, samples.length, offset * 2)
  return bytesRead === samples.length && samples.every(byte => byte === 0)
}

export async function refineIntervals(decoded: string, duration: number, candidates: Candidate[], read: ReadClip,
  protectedAudio: Interval[] = []) {
  const checked: Interval[] = []
  for (const ad of candidates) {
    const check = await recheck(ad, duration, read, protectedAudio)
    if (check) checked.push(check)
    else protectedAudio.push(ad)
  }

  const intervals: Interval[] = []
  const file = await open(decoded)
  try {
    const confirmed: Interval[] = []
    for (const check of checked) {
      if (protectedAudio.some(item => item.start < check.end && item.end > check.start)) continue
      const last = confirmed.at(-1)
      if (last && (last.end === check.start || await silentGap(file, last.end, check.start, protectedAudio))) {
        last.end = check.end
      } else confirmed.push(check)
    }
    for (const { start: from, end: to } of confirmed) {
      if (from === 0 && to === duration) continue
      const start = from === 0 ? 0 : await transition(file, from, 'start')
      const end = to === duration ? duration : await transition(file, to, 'end')
      if (start !== undefined && end !== undefined && start < end) intervals.push({ start, end })
    }
    return intervals
  } finally {
    await file.close()
  }
}
