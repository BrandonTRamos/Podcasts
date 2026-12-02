import type { FeedStore } from '../feeds/feedStore'
import { withUrlsRedactedFromErrors } from '../feeds/feedUrl'
import { fetchFile } from './fetchFile'
import { type Cue, readTranscript } from './readTranscript'

export interface TranscriptEvent {
  arguments: { episodeId: string }
}

export interface TranscriptResult {
  /**
   * `none`: the episode has no transcript, no longer exists, or its file holds
   * no cues. `unavailable`: the file couldn't be fetched, was too large, took
   * too long, or is in a format not read; asking again may find it.
   */
  outcome: 'found' | 'none' | 'unavailable'
  /** In the file's order; empty unless found. */
  cues: Cue[]
}

/** The largest transcript file read. */
export const TRANSCRIPT_FILE_LIMIT_BYTES = 10 * 1024 * 1024

/**
 * The most an answer's cues may come to, as JSON: what is carried back. AWS
 * AppSync carries at most 5 MB from a handler (its quota "Resolvers,
 * functions, and handlers response size", not adjustable), and this stays well
 * under it, so a transcript too long for it is answered unavailable rather
 * than failing in AppSync.
 */
export const TRANSCRIPT_CUES_LIMIT_BYTES = 1024 * 1024

const TRANSCRIPT_ACCEPT = 'application/json, text/vtt, application/srt;q=0.9, text/plain;q=0.8, */*;q=0.5'

const none = (): TranscriptResult => ({ outcome: 'none', cues: [] })
const unavailable = (): TranscriptResult => ({ outcome: 'unavailable', cues: [] })

/**
 * The `transcript` query: the cues in the transcript an episode's feed points
 * to (see `readTranscript.ts`). The browser can't fetch the file itself, as
 * most hosts don't allow it, so this does, each time it is asked: nothing is
 * kept. The file's address is a secret, as the feed's is, and is never logged
 * or answered with.
 */
export function createTranscriptHandler({ store }: { store: FeedStore }) {
  return withUrlsRedactedFromErrors('transcript', async ({ arguments: { episodeId } }: TranscriptEvent): Promise<TranscriptResult> => {
    const episode = await store.getEpisode(episodeId)
    if (!episode?.transcriptUrl) return none()
    const fetched = await fetchFile(episode.transcriptUrl, { maxBytes: TRANSCRIPT_FILE_LIMIT_BYTES, accept: TRANSCRIPT_ACCEPT })
    if (!fetched.ok) return fetched.reason === 'invalidUrl' ? none() : unavailable()
    const cues = readTranscript(fetched.text)
    if (cues === null) return unavailable()
    if (cues.length === 0) return none()
    if (Buffer.byteLength(JSON.stringify(cues)) > TRANSCRIPT_CUES_LIMIT_BYTES) return unavailable()
    return { outcome: 'found', cues }
  })
}
