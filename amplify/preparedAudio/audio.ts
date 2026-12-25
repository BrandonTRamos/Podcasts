import type { AudioFormat } from './format.js'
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
  intervals: { start: number, end: number }[]
}

export interface PinnedRecording {
  recordingId: string
  digest: string
  objectVersion: string
}

export interface StoredRecording {
  listenerId: string
  episodeId: string
  status: 'ready'
  manifest: Manifest
  objectVersion: string
  expires: number
}

export interface AudioStorage {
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
  if (version !== 1 || recordingId !== measured.recordingId || digest !== measured.digest ||
      durationSeconds !== measured.durationSeconds || !Number.isFinite(durationSeconds) || durationSeconds <= 0 ||
      !validId(recordingId) ||
      typeof digest !== 'string' || !/^[0-9a-f]{64}$/.test(digest) ||
      typeof analysisVersion !== 'string' || !/^[a-zA-Z0-9._-]{1,128}$/.test(analysisVersion) ||
      !Array.isArray(intervals)) return null
  const clean = []
  let previous = 0
  for (const interval of intervals) {
    if (!interval) return null
    const { start, end } = interval
    if (!Number.isFinite(start) || !Number.isFinite(end) || start < previous || start >= end || end > durationSeconds) return null
    clean.push({ start, end })
    previous = end
  }
  return { version, recordingId, digest, durationSeconds, analysisVersion, intervals: clean }
}

export const retentionDays = 30

function expiry(created: number) {
  return Math.floor(created / 1000) + retentionDays * 86400
}

/** The worker supplies its verified subject and measurement of the original file.
 * Delivery takes only the identity from the AppSync event. Expiry is in Unix seconds. */
export function createPreparedAudio(
  storage: AudioStorage,
  getEpisode: (id: string) => Promise<{ listenerId?: string | null } | null>,
  eligible = async (_listenerId: string) => false,
) {
  async function allowed(listenerId: string, episodeId: string) {
    return isListenerId(listenerId) && await eligible(listenerId) && (await getEpisode(episodeId))?.listenerId === listenerId
  }

  return {
    async publish(listenerId: string, episodeId: string, body: Uint8Array, recording: MeasuredRecording, input: Manifest) {
      const manifest = validated(input, recording)
      if (!manifest || !body.length || createHash('sha256').update(body).digest('hex') !== manifest.digest) {
        throw new Error('Invalid skip manifest')
      }
      if (!await allowed(listenerId, episodeId)) throw new Error('Cannot publish recording')
      const key = listenerId + '/' + manifest.recordingId
      await storage.upload(key, body, recording)
      const object = await storage.inspect(key)
      if (!object?.version || !validated(manifest, object) || object.size !== body.length ||
          (recording.format && recording.format !== object.format)) throw new Error('Incomplete recording')
      const expires = expiry(object.created)
      if (!(expires > Date.now() / 1000)) throw new Error('Expired recording')
      if (!await allowed(listenerId, episodeId)) throw new Error('Cannot publish recording')
      await storage.save({ listenerId, episodeId, status: 'ready', manifest, objectVersion: object.version, expires })
    },

    async grant(event: ListenerEvent, episodeId: string, pin?: PinnedRecording) {
      const listenerId = listenerIdOf(event)
      if (!await allowed(listenerId, episodeId)) return null
      const row = await storage.read(listenerId, episodeId)
      if (row?.status !== 'ready' || row.listenerId !== listenerId || row.episodeId !== episodeId || !row.manifest) return null
      const manifest = row.manifest
      if (pin !== undefined && (pin?.recordingId !== manifest.recordingId ||
          pin.digest !== manifest.digest || pin.objectVersion !== row.objectVersion)) return null
      if (!validId(manifest.recordingId)) return null
      const key = listenerId + '/' + manifest.recordingId
      const object = await storage.inspect(key)
      if (!object?.version || object.version !== row.objectVersion ||
          object.size <= 0 || expiry(object.created) !== row.expires || !(row.expires > Date.now() / 1000)) return null
      const clean = validated(manifest, object)
      if (!clean || !await allowed(listenerId, episodeId)) return null
      const signingDate = new Date()
      const now = Math.floor(signingDate.getTime() / 1000)
      const seconds = Math.min(300, row.expires - now)
      if (!(seconds > 0)) return null
      const url = await storage.sign(key, object.version, seconds, signingDate)
      return { ...clean, size: object.size, format: object.format, objectVersion: object.version, url, expiresAt: now + seconds }
    },
  }
}
