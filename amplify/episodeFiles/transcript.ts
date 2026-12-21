import type { FeedStore } from '../feeds/feedStore'
import { createEpisodeFileHandler, type EpisodeFileOutcome } from './episodeFile'
import { type Cue, readTranscript } from './readTranscript'

export interface TranscriptResult {
  /** `none` also when its file holds no cues, or is plainly not a transcript. */
  outcome: EpisodeFileOutcome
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

/** The `transcript` query: the cues in the transcript an episode's feed points to (see `readTranscript.ts`). */
export function createTranscriptHandler({ store }: { store: FeedStore }) {
  return createEpisodeFileHandler({
    query: 'transcript',
    store,
    addressOf: (episode) => episode.transcriptUrl,
    maxBytes: TRANSCRIPT_FILE_LIMIT_BYTES,
    accept: TRANSCRIPT_ACCEPT,
    read: readTranscript,
    fitsAnAnswer: cuesFitLimit,
    answer: (outcome, cues): TranscriptResult => ({ outcome, cues }),
  })
}

function cuesFitLimit(cues: Cue[]): boolean {
  let bytes = 2 // "[]"
  for (let i = 0; i < cues.length; i++) {
    bytes += (i > 0 ? 1 : 0) + Buffer.byteLength(JSON.stringify(cues[i]))
    if (bytes > TRANSCRIPT_CUES_LIMIT_BYTES) return false
  }
  return true
}
