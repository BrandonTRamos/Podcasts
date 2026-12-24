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

export async function analyzeWindows(duration: number, read: (window: Window) => Promise<string>) {
  if (!Number.isFinite(duration) || duration <= 0) throw new Error('Invalid recording duration')
  const observed: (Detection & { windowStart: number })[] = []
  for (let start = 0; start < duration; start += 440) {
    const window = { start, duration: Math.min(480, duration - start) }
    for (const item of parseDetections(await read(window), window.duration)) {
      const from = start + item.start
      const to = start + item.end
      const matches = observed.filter(ad => ad.start < to && ad.end > from)
      const prior = matches[0]
      if (!prior) {
        if (item.continuesBefore) throw new Error('Unresolved start of ad')
        observed.push({ ...item, start: from, end: to, windowStart: start })
        continue
      }

      // Join only consistent views of one spot. A cut edge needs a second view
      // that extends past it. For two observed edges keep the inner boundary.
      if (matches.length !== 1 || prior.windowStart === start || prior.category !== item.category
        || (item.continuesBefore ? prior.start >= from : Math.abs(prior.start - from) > 2)
        || (prior.continuesAfter ? to <= prior.end : Math.abs(prior.end - to) > 2)) {
        throw new Error('Conflicting audio predictions')
      }
      if (!item.continuesBefore) prior.start = Math.max(prior.start, from)
      prior.end = prior.continuesAfter ? to : Math.min(prior.end, to)
      prior.continuesAfter = item.continuesAfter
      prior.windowStart = start
      prior.confidence = Math.min(prior.confidence, item.confidence)
      if (prior.evidence !== item.evidence) prior.evidence += ' / ' + item.evidence
    }
    if (start + window.duration >= duration) break
  }

  const candidates: Candidate[] = []
  for (const { start, end, category, confidence, evidence, continuesAfter } of observed) {
    if (continuesAfter) throw new Error('Unresolved end of ad')
    if (category !== 'editorial') candidates.push({ start, end, category, confidence, evidence })
  }
  return candidates.sort((a, b) => a.start - b.start)
}
