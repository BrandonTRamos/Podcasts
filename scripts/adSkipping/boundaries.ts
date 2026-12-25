import { open, type FileHandle } from 'node:fs/promises'
import { overlaps, parseDetections, type Candidate, type Interval, type Window } from './candidates.ts'

export const sampleRate = 16000
export const bytesPerSecond = sampleRate * 2
const minimumConfidence = 0.9
const maxEdgeDisagreement = 2

// Fixed numeric fields only. These counts can be summed across recordings
// without exposing model evidence, audio positions or account identifiers.
export function boundaryCounts() {
  return {
    candidates: 0, rechecks: 0, confirmed: 0, skips: 0, inwardSkips: 0,
    lowConfidence: 0, noMatch: 0, multipleMatches: 0, categoryMismatch: 0,
    continuationMismatch: 0, edgeDisagreement: 0, protectedOverlap: 0,
    wholeRecording: 0, unsafeStart: 0, unsafeEnd: 0, collapsed: 0,
  }
}
type Counts = ReturnType<typeof boundaryCounts>

// A continuous quiet run (peak below -46 dBFS for 120 ms) excludes brief
// zero crossings and transients. Work in samples until we choose a cut.
async function pauses(file: FileHandle, offset: number, length: number) {
  const samples = Buffer.alloc(length * 2)
  const { bytesRead } = await file.read(samples, 0, samples.length, offset * 2)
  const runs: Interval[] = []
  let quiet = 0
  for (let i = 0; i <= bytesRead / 2; i++) {
    if (i < bytesRead / 2 && Math.abs(samples.readInt16LE(i * 2)) < 164) {
      quiet++
      continue
    }
    if (quiet >= 0.12 * sampleRate) {
      runs.push({ start: offset + i - quiet, end: offset + i })
    }
    quiet = 0
  }
  return { runs, limit: offset + bytesRead / 2 }
}

async function quietRun(file: FileHandle, edge: number, side: 'start' | 'end' | 'gap') {
  const offset = Math.max(0, Math.round((edge - 0.5) * sampleRate))
  const { runs, limit } = await pauses(file, offset, sampleRate)
  if (!runs.length) return
  const [run] = runs
  // Multiple pauses or missing activity on the ad side veto any fallback.
  if (runs.length > 1 || (side !== 'end' && run.end === limit) || (side !== 'start' && run.start === offset)) return null
  return { start: run.start / sampleRate, end: run.end / sampleRate }
}

type ReadClip = (window: Window) => Promise<string>

async function transition(file: FileHandle, edge: number, side: 'start' | 'end', budget: number) {
  const run = await quietRun(file, edge, side)
  if (run === null) return
  if (run) {
    const middle = (run.start + run.end) / 2
    const cut = side === 'start' ? Math.max(edge, middle) : Math.min(edge, middle)
    if (cut >= run.start + 0.05 && cut <= run.end - 0.05) return { cut, inward: false }
  }
  if (budget < maxEdgeDisagreement) return

  // Keep uncertain audio audible. Inspect half a second beyond the furthest
  // allowed cut plus one full pause so a competing run cannot be truncated.
  const span = budget + 0.5 + 0.12
  const offset = Math.ceil((side === 'start' ? edge : edge - span) * sampleRate)
  const last = Math.floor((side === 'start' ? edge + span : edge) * sampleRate)
  const { runs, limit } = await pauses(file, offset, last - offset)
  // Both estimates can err in the same direction. Leave the full timing
  // tolerance audible inside their intersection, even if an earlier pause exists.
  const midpoint = (pause: Interval) => Math.round((pause.start + pause.end) / 2)
  if (side === 'end') runs.reverse()
  const nearest = runs.find(pause => Math.abs(midpoint(pause) / sampleRate - edge) >= maxEdgeDisagreement)
  if (!nearest || nearest.start === offset || nearest.end === limit) return
  const center = midpoint(nearest)
  const cut = center / sampleRate
  if (Math.abs(cut - edge) > budget) return
  if (runs.some(other => other !== nearest && other.start < center + sampleRate / 2
    && other.end > center - sampleRate / 2)) return
  return { cut, inward: true }
}

// Cover even a long read with short clips, with four seconds of context on
// each side. A split read must be the same uninterrupted ad in every view.
async function recheck(ad: Candidate, duration: number, read: ReadClip, protectedAudio: Interval[],
  counts: Counts): Promise<Interval | keyof Counts> {
  if (ad.confidence < minimumConfidence) return 'lowConfidence'
  const length = ad.end - ad.start
  const parts = Math.ceil(length / 30)
  let { start, end } = ad
  for (let i = 0; i < parts; i++) {
    let offset = Math.max(0, Math.floor(ad.start + length * i / parts) - 4)
    let limit = Math.min(duration, Math.ceil(ad.start + length * (i + 1) / parts) + 4)
    if (offset === 0 && limit === duration) {
      offset = Math.floor(ad.start / 2)
      limit = Math.min(duration, Math.ceil((ad.end + duration) / 2))
      if (offset === 0 && limit === duration) return 'wholeRecording'
    }
    const window = { start: offset, duration: limit - offset }
    const detections = parseDetections(await read(window), window.duration)
    counts.rechecks++
    for (const item of detections) {
      if (item.category === 'editorial' || item.confidence < minimumConfidence) {
        protectedAudio.push({ start: item.start + offset, end: item.end + offset })
      }
    }
    const matches = detections.filter(item => item.start + offset < ad.end && item.end + offset > ad.start)
    if (!matches.length) return 'noMatch'
    // A coarse edge can extend into the next spot or a disclosure. Require
    // one timing match and no competing detection inside the focused read.
    const continuous = matches.filter(item => item.continuesBefore === (i > 0) && item.continuesAfter === (i < parts - 1))
    if (!continuous.length) return 'continuationMismatch'
    const aligned = continuous.filter(item => (item.continuesBefore || Math.abs(item.start + offset - ad.start) <= maxEdgeDisagreement)
      && (item.continuesAfter || Math.abs(item.end + offset - ad.end) <= maxEdgeDisagreement))
    if (!aligned.length) return 'edgeDisagreement'
    const check = aligned[0]
    if (aligned.length > 1 || matches.some(item => item !== check && overlaps(item, check))) return 'multipleMatches'
    if (check.category !== ad.category) return 'categoryMismatch'
    if (check.confidence < minimumConfidence) return 'lowConfidence'
    if (!check.continuesBefore) start = Math.max(start, check.start + offset)
    if (!check.continuesAfter) end = Math.min(end, check.end + offset)
  }
  return { start, end }
}

// Join only inside a single quiet run with activity on both sides. Even one
// voiced sample in the gap, or any protected material, vetoes the join.
async function silentGap(file: FileHandle, from: number, to: number, protectedAudio: Interval[]) {
  if (to <= from || to - from > 0.25 || protectedAudio.some(p => overlaps(p, { start: from, end: to }))) return false
  const run = await quietRun(file, (from + to) / 2, 'gap')
  return run && run.start <= from - 0.01 && run.end >= to + 0.01
}

export async function refineIntervals(decoded: string, duration: number, candidates: Candidate[], read: ReadClip,
  protectedAudio: Interval[] = [], counts = boundaryCounts()) {
  counts.candidates += candidates.length
  const checked: Interval[] = []
  for (const ad of candidates) {
    const check = await recheck(ad, duration, read, protectedAudio, counts)
    if (typeof check === 'string') {
      counts[check]++
      protectedAudio.push(ad)
    } else checked.push(check)
  }

  const intervals: Interval[] = []
  const file = await open(decoded)
  try {
    const confirmed: Interval[] = []
    for (const check of checked) {
      if (protectedAudio.some(item => overlaps(item, check))) {
        counts.protectedOverlap++
        continue
      }
      counts.confirmed++
      const last = confirmed.at(-1)
      if (last && (last.end === check.start || await silentGap(file, last.end, check.start, protectedAudio))) {
        last.end = check.end
      } else confirmed.push(check)
    }
    for (const { start: from, end: to } of confirmed) {
      if (from === 0 && to === duration) {
        counts.wholeRecording++
        continue
      }
      const budget = Math.min(4, (to - from) / 5)
      const start = from === 0 ? { cut: 0, inward: false } : await transition(file, from, 'start', budget)
      const end = to === duration ? { cut: duration, inward: false } : await transition(file, to, 'end', budget)
      if (start === undefined) counts.unsafeStart++
      if (end === undefined) counts.unsafeEnd++
      if (start === undefined || end === undefined) continue
      if (start.cut < end.cut) {
        intervals.push({ start: start.cut, end: end.cut })
        if (start.inward || end.inward) counts.inwardSkips++
      } else counts.collapsed++
    }
    counts.skips += intervals.length
    return intervals
  } finally {
    await file.close()
  }
}
