import { createHash } from 'node:crypto'

export interface Interval {
  start: number
  end: number
}

/** Source coordinates retained for listening history, links and chapters. The
 * corresponding samples are already absent from the uploaded audio. */
export interface Timeline {
  sourceDurationSeconds: number
  removed: Interval[]
}

export interface TimelineStorage {
  uploadTimeline(key: string, body: Uint8Array, digest: string): Promise<void>
  readTimeline(key: string): Promise<Uint8Array | undefined>
}

export function cleanIntervals(intervals: readonly Interval[], durationSeconds: number) {
  if (!Array.isArray(intervals)) return null
  const clean = []
  let previous = 0
  for (const interval of intervals) {
    if (!interval) return null
    const { start, end } = interval
    if (!Number.isFinite(start) || !Number.isFinite(end) || start < previous || start >= end || end > durationSeconds) return null
    clean.push({ start, end })
    previous = end
  }
  return clean
}

export function cleanTimeline(timeline: Timeline | undefined, durationSeconds: number): Timeline | undefined {
  if (!timeline || !Number.isFinite(durationSeconds) || durationSeconds <= 0) return
  const { sourceDurationSeconds } = timeline
  if (!Number.isFinite(sourceDurationSeconds) || sourceDurationSeconds <= 0) return
  const removed = cleanIntervals(timeline.removed, sourceDurationSeconds)
  if (!removed) return
  const expected = removed.reduce((remaining, cut) => remaining - (cut.end - cut.start), sourceDurationSeconds)
  if (!(expected > 0) || Math.abs(expected - durationSeconds) > 0.001) return
  return { sourceDurationSeconds, removed }
}

// Keep grants bounded even if a stored object is unexpectedly large.
export const maxTimelineBytes = 128 * 1024

function checksum(bytes: Uint8Array) {
  return createHash('sha256').update(bytes).digest('hex')
}

/** Immutable, content-addressed companion to this recording in the same private
 * prefix. Only its checksum goes into the conditional ready write. */
export async function saveTimeline(storage: TimelineStorage, key: string, timeline: Timeline) {
  const bytes = Buffer.from(JSON.stringify(timeline))
  if (bytes.length > maxTimelineBytes) throw new Error('Oversized timeline')
  const digest = checksum(bytes)
  const path = key + '.timeline-' + digest
  await storage.uploadTimeline(path, bytes, digest)
  const stored = await storage.readTimeline(path)
  if (!stored || checksum(stored) !== digest) throw new Error('Incomplete timeline')
  return digest
}

export async function loadTimeline(storage: TimelineStorage, key: string, digest?: string): Promise<Timeline | undefined> {
  if (typeof digest !== 'string' || !/^[a-f0-9]{64}$/.test(digest)) return
  const bytes = await storage.readTimeline(key + '.timeline-' + digest)
  if (!bytes || bytes.length > maxTimelineBytes || checksum(bytes) !== digest) return
  try {
    return JSON.parse(Buffer.from(bytes).toString())
  } catch {
    return
  }
}
