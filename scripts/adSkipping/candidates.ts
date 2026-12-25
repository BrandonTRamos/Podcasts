export interface Window {
  start: number
  duration: number
}

export interface Candidate {
  start: number
  end: number
  category: 'paid-spot' | 'sponsor-read'
  confidence: number
  evidence: string
}

type Detection = Omit<Candidate, 'category'> & {
  category: Candidate['category'] | 'editorial'
  continuesBefore: boolean
  continuesAfter: boolean
}

export function parseDetections(text: string, duration: number): Detection[] {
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
    if (!item || Object.keys(item).length !== 7
      || !Number.isFinite(item.start) || !Number.isFinite(item.end)
      || item.start < 0 || item.end <= item.start || item.end > duration
      || !['paid-spot', 'sponsor-read', 'editorial'].includes(item.category)
      || !Number.isFinite(item.confidence) || item.confidence < 0 || item.confidence > 1
      || typeof item.evidence !== 'string' || !item.evidence.trim()
      || (item.continuesBefore && item.start !== 0)
      || (item.continuesAfter && item.end !== duration)
      || typeof item.continuesBefore !== 'boolean' || typeof item.continuesAfter !== 'boolean') {
      throw new Error('Invalid candidate in analysis')
    }
  }
  return result.candidates
}

export type Interval = Pick<Candidate, 'start' | 'end'>

export function overlaps(a: Interval, b: Interval) {
  return a.start < b.end && b.start < a.end
}

// A small timing error can touch a neighbor as well. Pair only mutual best
// matches, before moving any edges, so input order cannot change the result.
function distance(left: Detection, right: Detection) {
  if (!overlaps(left, right) || left.category !== right.category) return Infinity
  const start = right.continuesBefore && left.start < right.start ? 0 : Math.abs(left.start - right.start)
  const end = left.continuesAfter && right.end > left.end ? 0 : Math.abs(left.end - right.end)
  if ((right.continuesBefore && left.start >= right.start) || (left.continuesAfter && right.end <= left.end)
    || start > 2 || end > 2) return Infinity
  return start + end
}

function closest(items: Detection[], score: (item: Detection) => number) {
  let best: Detection | undefined
  let min = Infinity
  for (const item of items) {
    const value = score(item)
    if (value === min) best = undefined
    if (value < min) {
      best = item
      min = value
    }
  }
  return best
}

export async function analyzeWindows(duration: number, read: (window: Window) => Promise<string>,
  protectedAudio: Interval[] = []) {
  if (!Number.isFinite(duration) || duration <= 0) throw new Error('Invalid recording duration')
  const observed: Detection[] = []
  for (let start = 0; start < duration; start += 440) {
    const window = { start, duration: Math.min(480, duration - start) }
    const next = parseDetections(await read(window), window.duration)
      .map(item => ({ ...item, start: start + item.start, end: start + item.end }))
      .sort((a, b) => a.start - b.start)
    if (next.some((item, i) => i && item.start < next[i - 1].end)) throw new Error('Overlapping detections')
    for (const item of next) {
      // Keep the full original veto, even if a later window narrows the detection.
      if (item.category === 'editorial') protectedAudio.push({ start: item.start, end: item.end })
    }
    const previous = observed.filter(ad => ad.end > start)
    const pairs = next.map(item => {
      const prior = closest(previous, ad => distance(ad, item))
      return prior && closest(next, ad => distance(prior, ad)) === item ? prior : undefined
    })
    next.forEach((item, i) => {
      const prior = pairs[i]
      if (!prior) {
        observed.push(item)
        return
      }
      if (!item.continuesBefore) prior.start = Math.max(prior.start, item.start)
      prior.end = prior.continuesAfter ? item.end : Math.min(prior.end, item.end)
      prior.continuesAfter = item.continuesAfter
      prior.confidence = Math.min(prior.confidence, item.confidence)
      if (prior.evidence !== item.evidence) prior.evidence += ' / ' + item.evidence
    })
    if (start + window.duration >= duration) break
  }

  const candidates: Candidate[] = []
  const partials = observed.filter(item => item.continuesBefore || item.continuesAfter)
  protectedAudio.push(...partials)
  for (const ad of observed) {
    const { start, end, category, confidence, evidence } = ad
    if (category === 'editorial') continue
    if (observed.some(other => other !== ad && overlaps(other, ad)) || protectedAudio.some(p => overlaps(p, ad))) {
      protectedAudio.push(ad)
      continue
    }
    candidates.push({ start, end, category, confidence, evidence })
  }
  // Do not classify a recording with only partial evidence as ad-free.
  if (partials.length && !candidates.length) throw new Error('Unresolved ad')
  return candidates.sort((a, b) => a.start - b.start)
}
