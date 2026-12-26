import type { Interval } from '../../amplify/preparedAudio/timeline.ts'

const minimumConfidence = 0.9

export interface Window {
  start: number
  duration: number
  endsRecording: boolean
}

export interface Candidate {
  start: number
  end: number
  category: 'paid-spot' | 'sponsor-read'
  confidence: number
  evidence: string
}

type Prediction = Omit<Candidate, 'category'> & {
  category: Candidate['category'] | 'editorial'
}

type Detection = Prediction & {
  continuesBefore: boolean
  continuesAfter: boolean
}

function validPrediction(item: Prediction, duration: number) {
  return item && Number.isFinite(item.start) && Number.isFinite(item.end)
    && item.start >= 0 && item.end > item.start && item.end <= duration
    && ['paid-spot', 'sponsor-read', 'editorial'].includes(item.category)
    && Number.isFinite(item.confidence) && item.confidence >= 0 && item.confidence <= 1
    && typeof item.evidence === 'string' && item.evidence.trim().length > 0
}

export function parseDetections(text: string, { duration, start, endsRecording }: Window): Detection[] {
  let result
  try {
    result = JSON.parse(text)
  } catch {
    throw new Error('Incomplete or malformed analysis')
  }
  if (result?.complete !== true || !Array.isArray(result.candidates) || Object.keys(result).length !== 2) {
    throw new Error('Incomplete analysis')
  }
  for (const item of result.candidates) {
    // Accept subtraction noise only if both values map to the identical source
    // time. No tolerance that could turn a genuinely shorter span into an end cut.
    if (endsRecording && Number.isFinite(item?.end) && start + item.end === start + duration) item.end = duration
    if (!validPrediction(item, duration) || Object.keys(item).length !== 7
      || (item.continuesBefore && item.start !== 0)
      || (item.continuesAfter && item.end !== duration)
      || typeof item.continuesBefore !== 'boolean' || typeof item.continuesAfter !== 'boolean') {
      throw new Error('Invalid candidate in analysis')
    }
  }
  return result.candidates
}

// Exact repeats provide one edge. Distinct qualifying edges leave the stitch ambiguous.
function uniqueFragment(items: Detection[]) {
  let best: Detection | undefined
  for (const item of items) {
    if (best && (item.start !== best.start || item.end !== best.end
      || item.continuesBefore !== best.continuesBefore || item.continuesAfter !== best.continuesAfter)) return
    if (!best || item.confidence > best.confidence) best = item
  }
  return best
}

export function analysisWindows(duration: number) {
  if (!Number.isFinite(duration) || duration <= 0) throw new Error('Invalid recording duration')
  const windows: Window[] = []
  for (let start = 0; start < duration; start += 440) {
    // A 16 kHz sample takes exactly 0.0000625 seconds. Avoid asking Astra to
    // copy trailing binary subtraction noise from a fractional final window.
    const remaining = Number((duration - start).toFixed(7))
    const length = start + remaining === duration ? remaining : duration - start
    const window = { start, duration: Math.min(480, length), endsRecording: start + 480 >= duration }
    windows.push(window)
    if (window.endsRecording) break
  }
  return windows
}

export function reconcile(windows: Window[], results: Detection[][]) {
  if (results.length !== windows.length) throw new Error('Incomplete analysis')
  const candidates: Prediction[] = []
  let pending: Detection | undefined
  let sawPartial = false
  for (const [index, { start, duration, endsRecording }] of windows.entries()) {
    const ads: Detection[] = []
    for (const item of results[index]) {
      const edges = { start: start + item.start, end: start + item.end }
      if (item.category === 'editorial') {
        // Even a clipped observation protects the audible part of a gap.
        candidates.push({ ...edges, category: item.category, confidence: item.confidence, evidence: item.evidence })
      } else if (item.confidence >= minimumConfidence || (!item.continuesBefore && !item.continuesAfter)) {
        ads.push({ ...item, ...edges })
      }
    }

    // Only stitch complementary fragments that cover the whole overlap.
    // A complete detection never depends on what the other window heard.
    const next = uniqueFragment(ads.filter(ad => ad.continuesBefore))
    const outgoing = uniqueFragment(ads.filter(ad => ad.continuesAfter))
    if (pending && next && pending.start < next.start && pending.end < next.end) {
      next.start = pending.start
      next.continuesBefore = false
      next.confidence = Math.min(pending.confidence, next.confidence)
      if (pending.evidence !== next.evidence) next.evidence = pending.evidence + ' / ' + next.evidence
    }
    // The decoded end can supply a missing right edge, never a missing onset.
    // Keep ambiguous, disputed and whole-recording fragments unresolved.
    if (endsRecording && outgoing && !outgoing.continuesBefore && outgoing.start > 0 && outgoing.start !== start
      && outgoing.end === start + duration
      && !candidates.some(item => item.category === 'editorial' && item.end > outgoing.start && item.start < outgoing.end)) {
      outgoing.continuesAfter = false
    }
    pending = outgoing?.continuesBefore ? undefined : outgoing
    for (const { start, end, category, confidence, evidence, continuesBefore, continuesAfter } of ads) {
      if (continuesBefore || continuesAfter) sawPartial = true
      else candidates.push({ start, end, category, confidence, evidence })
    }
  }
  // Do not classify a recording with only partial evidence as ad-free.
  if (sawPartial && !candidates.some(ad => ad.category !== 'editorial' && ad.confidence >= minimumConfidence)) throw new Error('Unresolved ad')
  return candidates.sort((a, b) => a.start - b.start || a.end - b.end)
}

export const analysisVersion = 'astra-6.3-v8'

export function selectIntervals(duration: number, candidates: readonly Prediction[]): Interval[] {
  if (!Number.isFinite(duration) || duration <= 0) throw new Error('Invalid recording duration')
  const intervals: Interval[] = []
  const qualified = candidates.filter(ad => {
    if (!validPrediction(ad, duration)
      || ('continuesBefore' in ad && ad.continuesBefore !== false)
      || ('continuesAfter' in ad && ad.continuesAfter !== false)) throw new Error('Invalid source candidate')
    return ad.category !== 'editorial' && ad.confidence >= minimumConfidence
  })
  const editorial = candidates.filter(item => item.category === 'editorial')
  for (const { start, end } of qualified.sort((a, b) => a.start - b.start)) {
    const last = intervals.at(-1)
    // Only the open gap can be protected. A conflicting label inside an ad
    // cannot shorten it or prevent the union of overlapping detections.
    if (last && (start <= last.end || (start - last.end <= 2 + start * Number.EPSILON
      && !editorial.some(item => item.start < start && item.end > last.end)))) {
      last.end = Math.max(last.end, end)
    } else intervals.push({ start, end })
  }
  return intervals
}
