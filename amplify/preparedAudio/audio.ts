import { indexMP3, playbackIndex, type StoredIndex } from './mp3Index.js'
import type { AudioFormat } from './format.js'
import { cleanIntervals, cleanTimeline, loadTimeline, saveTimeline, type Interval, type Timeline, type TimelineStorage } from './timeline.js'
import { createHash } from 'node:crypto'
import { isListenerId, listenerIdOf, type ListenerEvent } from '../data/listener.js'

export interface Recording {
  recordingId: string
  digest: string
  durationSeconds: number
}

interface MeasuredRecording extends Recording {
  format?: AudioFormat
}

export interface Manifest extends Recording {
  version: number
  analysisVersion: string
  intervals: Interval[]
  timeline?: Timeline
}

export interface PinnedRecording {
  recordingId: string
  digest: string
  objectVersion: string
}

export interface StoredRecording {
  listenerId: string
  episodeId: string
  status: 'ready' | 'correction'
  mp3Index?: StoredIndex
  correctionFor?: string
  manifest: Omit<Manifest, 'timeline'> & { timelineDigest?: string }
  objectVersion: string
  expires: number
}

export interface AudioStorage extends TimelineStorage {
  upload(key: string, body: Uint8Array, recording: MeasuredRecording): Promise<void>
  inspect(key: string): Promise<Recording & { version: string, created: number, size: number, format?: string } | undefined>
  save(row: StoredRecording): Promise<void>
  read(listenerId: string, episodeId: string): Promise<StoredRecording | undefined>
  sign(key: string, version: string, seconds: number, signingDate: Date): Promise<string>
}

function validId(id: string) {
  return typeof id === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(id)
}

// Copy only public fields. Analysis evidence and enclosure URLs never belong in a grant.
function validated(input: Manifest, measured: Recording): Manifest | null {
  const { recordingId, digest, durationSeconds, version, analysisVersion, intervals } = input
  if ((version !== 1 && version !== 2) || recordingId !== measured.recordingId || digest !== measured.digest ||
      durationSeconds !== measured.durationSeconds || !Number.isFinite(durationSeconds) || durationSeconds <= 0 ||
      !validId(recordingId) ||
      typeof digest !== 'string' || !/^[0-9a-f]{64}$/.test(digest) ||
      typeof analysisVersion !== 'string' || !/^[a-zA-Z0-9._-]{1,128}$/.test(analysisVersion) ||
      !Array.isArray(intervals)) return null
  const clean = cleanIntervals(intervals, durationSeconds)
  if (!clean) return null
  const base = { version, recordingId, digest, durationSeconds, analysisVersion, intervals: clean }
  if (version === 1) return input.timeline === undefined ? base : null
  const timeline = cleanTimeline(input.timeline, durationSeconds)
  return clean.length === 0 && timeline ? { ...base, timeline } : null
}

export const retentionDays = 30

function expiry(created: number) {
  return Math.floor(created / 1000) + retentionDays * 86400
}

function fingerprint(...parts: unknown[]) {
  return createHash('sha256').update(JSON.stringify(parts)).digest('hex')
}

const fragmentsVersion = 'astra-6.3-v5'
const wholeSpotVersion = 'astra-6.3-v6'

function wholeSpotKey(correctionKey: string, previous: Manifest) {
  return 'whole-spot-' + fingerprint(correctionKey, previous.recordingId, wholeSpotVersion)
}

// Both manifests are validated and sorted. A spot can absorb adjacent fragments
// and their intervening disclosures, but it cannot introduce a standalone skip.
function extendsSpots(previous: Manifest, next: Manifest) {
  if (previous.analysisVersion !== fragmentsVersion || next.analysisVersion !== wholeSpotVersion) return false
  const fragments = previous.intervals
  let index = 0
  let lastEnd = -1
  let expanded = false
  for (const { start, end } of next.intervals) {
    if (start <= lastEnd || !fragments[index] || fragments[index].start >= end) return false
    let covered = start
    while (index < fragments.length && fragments[index].start < end) {
      const fragment = fragments[index++]
      if (fragment.start < covered || fragment.end > end) return false
      if (fragment.start > covered) expanded = true
      covered = fragment.end
    }
    if (covered < end) expanded = true
    lastEnd = end
  }
  return index === fragments.length && expanded
}

/** The worker supplies its verified subject and measurement of the final file.
 * Delivery takes only the identity from the AppSync event. Expiry is in Unix seconds. */
export function createPreparedAudio(
  storage: AudioStorage,
  getEpisode: (id: string) => Promise<{ listenerId?: string | null } | null>,
  eligible = async (_listenerId: string) => false,
) {
  async function allowed(listenerId: string, episodeId: string) {
    return isListenerId(listenerId) && await eligible(listenerId) && (await getEpisode(episodeId))?.listenerId === listenerId
  }

  async function original(listenerId: string, episodeId: string) {
    if (!await allowed(listenerId, episodeId)) return null
    const row = await storage.read(listenerId, episodeId)
    if (row?.status !== 'ready' || row.listenerId !== listenerId || row.episodeId !== episodeId ||
        !validId(row.manifest?.recordingId)) return null
    const key = listenerId + '/' + row.manifest.recordingId
    const [object, timeline] = await Promise.all([
      storage.inspect(key),
      row.manifest.version === 2 ? loadTimeline(storage, key, row.manifest.timelineDigest) : undefined,
    ])
    if (!object?.version || object.version !== row.objectVersion ||
        object.size <= 0 || expiry(object.created) !== row.expires || !(row.expires > Date.now() / 1000)) return null
    const manifest = validated({ ...row.manifest, timeline }, object)
    if (!manifest) return null
    // Feed Episode IDs contain a colon. Bind this separate key to the complete original result.
    const correctionKey = 'correction-' + fingerprint(listenerId, episodeId, manifest, object.version, row.expires)
    const expires = row.expires
    const review = async (id: string) => {
      const stored = await storage.read(listenerId, id).catch(() => undefined)
      if (stored?.status !== 'correction' || stored.correctionFor !== episodeId || stored.listenerId !== listenerId ||
          stored.episodeId !== id || stored.objectVersion !== object.version || stored.expires !== expires || !stored.manifest) return null
      const corrected = validated(stored.manifest, object)
      // Only the public pin changes. Keep the original review ID derivation for existing sessions.
      return corrected?.intervals.length ? { ...corrected, recordingId: 'review-' + fingerprint(id, corrected) } : null
    }
    return { key, object, manifest, expires, correctionKey, review, index: row.mp3Index }
  }

  return {
    async publish(listenerId: string, episodeId: string, body: Uint8Array, recording: MeasuredRecording, input: Manifest) {
      const manifest = validated(input, recording)
      if (!manifest || !body.length || createHash('sha256').update(body).digest('hex') !== manifest.digest) {
        throw new Error('Invalid recording manifest')
      }
      if (!await allowed(listenerId, episodeId)) throw new Error('Cannot publish recording')
      const key = listenerId + '/' + manifest.recordingId
      await storage.upload(key, body, recording)
      const object = await storage.inspect(key)
      if (!object?.version || !validated(manifest, object) || object.size !== body.length ||
          (recording.format && recording.format !== object.format)) throw new Error('Incomplete recording')
      const expires = expiry(object.created)
      if (!(expires > Date.now() / 1000)) throw new Error('Expired recording')
      const { timeline, ...metadata } = manifest
      const stored = timeline ? { ...metadata, timelineDigest: await saveTimeline(storage, key, timeline) } : metadata
      const mp3Index = await indexMP3(body, object)
      if (!await allowed(listenerId, episodeId)) throw new Error('Cannot publish recording')
      await storage.save({ listenerId, episodeId, status: 'ready', manifest: stored, objectVersion: object.version, expires,
        ...(mp3Index && { mp3Index }) })
    },

    /** Operator only. Supply verified intervals measured on the original object. */
    async correct(listenerId: string, episodeId: string, proposal: Manifest & PinnedRecording) {
      const input = structuredClone(proposal)
      const source = await original(listenerId, episodeId)
      const manifest = source && validated(input, source.object)
      if (!source || source.manifest.version !== 1 || source.manifest.intervals.length || !manifest?.intervals.length ||
          source.object.version !== input.objectVersion || !await allowed(listenerId, episodeId)) {
        throw new Error('Cannot correct recording')
      }
      await storage.save({ listenerId, episodeId: source.correctionKey, status: 'correction', correctionFor: episodeId,
        manifest, objectVersion: source.object.version, expires: source.expires })
    },

    /** Operator only. Extend reviewed v5 skips on this exact recording once. */
    async extendSpots(listenerId: string, episodeId: string, proposal: Manifest & PinnedRecording) {
      // Snapshot the pin and nested intervals before any asynchronous checks.
      const input = structuredClone(proposal)
      const source = await original(listenerId, episodeId)
      if (!source || source.manifest.version !== 1) throw new Error('Cannot extend spots')
      const previous = source.manifest.intervals.length ? source.manifest : await source.review(source.correctionKey)
      const manifest = previous && validated(input, previous)
      if (!previous || !manifest || !extendsSpots(previous, manifest) ||
          input.objectVersion !== source.object.version || !await allowed(listenerId, episodeId)) {
        throw new Error('Cannot extend spots')
      }
      await storage.save({ listenerId, episodeId: wholeSpotKey(source.correctionKey, previous), status: 'correction',
        correctionFor: episodeId, manifest: { ...manifest, recordingId: source.manifest.recordingId },
        objectVersion: source.object.version, expires: source.expires })
    },

    async grant(event: ListenerEvent, episodeId: string, requested?: PinnedRecording) {
      const pin = requested === undefined ? undefined : { ...requested }
      const listenerId = listenerIdOf(event)
      const source = await original(listenerId, episodeId)
      if (!source) return null
      const { key, object, manifest, expires, correctionKey, review } = source
      if (pin !== undefined && (pin?.digest !== manifest.digest || pin.objectVersion !== object.version)) return null
      let clean = manifest
      if (manifest.version === 1 && !manifest.intervals.length && pin?.recordingId !== manifest.recordingId) {
        clean = await review(correctionKey) ?? manifest
      }
      if (clean.analysisVersion === fragmentsVersion && clean.intervals.length && pin?.recordingId !== clean.recordingId) {
        const extended = await review(wholeSpotKey(correctionKey, clean))
        if (extended && extendsSpots(clean, extended)) clean = extended
      }
      if (pin !== undefined && pin.recordingId !== clean.recordingId) return null
      if (!await allowed(listenerId, episodeId)) return null
      const signingDate = new Date()
      const now = Math.floor(signingDate.getTime() / 1000)
      const seconds = Math.min(300, expires - now)
      if (!(seconds > 0)) return null
      const url = await storage.sign(key, object.version, seconds, signingDate)
      const mp3Index = clean.timeline || clean.intervals.length ? playbackIndex(object, source.index) : undefined
      return { ...clean, ...(mp3Index && { mp3Index }), size: object.size, format: object.format, objectVersion: object.version, url, expiresAt: now + seconds }
    },
  }
}
