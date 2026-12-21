import { normaliseFeedUrl, withUrlsRedactedFromErrors } from './feedUrl'
import { type FetchFeedResult, fetchFeed } from './fetchFeed'
import type { ParsedEpisode, ParsedFeed, ParsedPodcast } from './parseFeed'
import { newestFirst } from '../data/latestEpisodes'

export interface PreviewPodcastEvent {
  arguments: { feedUrl: string }
}

export type PreviewOutcome = 'found' | 'invalidUrl' | 'unreachable' | 'notAFeed'

// Only these fields are public. The feed and its file addresses remain on the backend.
export type PreviewEpisode = Pick<ParsedEpisode, 'guid' | 'title' | 'publishedAt' | 'durationSeconds' | 'enclosureUrl' | 'showNotes'>

export interface PreviewPodcast extends ParsedPodcast {
  episodes: PreviewEpisode[]
}

export interface PreviewPodcastResult {
  outcome: PreviewOutcome
  podcast: PreviewPodcast | null
}

/** Most episodes returned for a preview: the newest this many. */
export const PREVIEW_EPISODE_LIMIT = 25

/** Defensive UTF-8 byte caps keeping even pathological feeds well under AppSync's response limit. */
export const PREVIEW_DESCRIPTION_LIMIT_BYTES = 20 * 1024
export const PREVIEW_SHOW_NOTES_LIMIT_BYTES = 50 * 1024
export const PREVIEW_PAYLOAD_LIMIT_BYTES = 512 * 1024

/**
 * The `previewPodcast` query: fetches a public RSS feed and returns the show's
 * metadata, description, and newest episodes with show notes without storing
 * anything in the library.
 */
export function createPreviewPodcastHandler({
  readFeed = fetchFeed,
}: {
  readFeed?: (feedUrl: string) => Promise<Exclude<FetchFeedResult, { changed: false }>>
} = {}) {
  return withUrlsRedactedFromErrors(
    'previewPodcast',
    async ({ arguments: { feedUrl } }: PreviewPodcastEvent): Promise<PreviewPodcastResult> => {
      const fetched = await readFeed(normaliseFeedUrl(feedUrl) ?? feedUrl)
      if (!fetched.ok) return { outcome: fetched.reason, podcast: null }
      return { outcome: 'found', podcast: buildPreview(fetched.feed) }
    },
  )
}

const NULL_JSON_BYTES = 4

function buildPreview({ podcast, titled, episodes }: ParsedFeed): PreviewPodcast {
  const newest = newestFirst(episodes).slice(0, PREVIEW_EPISODE_LIMIT)
  const preview: PreviewPodcast = {
    title: titled ? podcast.title : '',
    author: podcast.author,
    artworkUrl: podcast.artworkUrl,
    description: podcast.description !== null ? capText(podcast.description, PREVIEW_DESCRIPTION_LIMIT_BYTES).text : null,
    episodes: newest.map(({ guid, title, publishedAt, durationSeconds, enclosureUrl }) => ({
      guid, title, publishedAt, durationSeconds, enclosureUrl, showNotes: null,
    })),
  }

  let remaining = PREVIEW_PAYLOAD_LIMIT_BYTES - jsonBytes({ outcome: 'found', podcast: preview })
  for (const [i, { showNotes }] of newest.entries()) {
    if (remaining <= 0) break
    if (!showNotes) continue
    const capped = capText(showNotes, PREVIEW_SHOW_NOTES_LIMIT_BYTES, remaining + NULL_JSON_BYTES)
    if (!capped.text) continue
    preview.episodes[i].showNotes = capped.text
    remaining -= Math.max(0, capped.bytes - NULL_JSON_BYTES)
  }
  return preview
}

function jsonBytes(value: unknown): number {
  return Buffer.byteLength(JSON.stringify(value), 'utf8')
}

function capText(text: string, maxUtf8Bytes: number, maxJsonBytes = Infinity): { text: string; bytes: number } {
  const measure = (value: string): number | null => {
    if (Buffer.byteLength(value, 'utf8') > maxUtf8Bytes) return null
    if (maxJsonBytes === Infinity) return 0
    const bytes = jsonBytes(value)
    return bytes <= maxJsonBytes ? bytes : null
  }
  const direct = measure(text)
  if (direct !== null) return { text, bytes: direct }

  let low = 0
  let bestText = ''
  let bestBytes = 2 // ""
  // A UTF-16 prefix cannot have more code units than its UTF-8 bytes.
  let high = Math.min(text.length, maxUtf8Bytes + 1, maxJsonBytes + 1)
  while (low < high) {
    const mid = (low + high + 1) >> 1
    const candidate = stripTrailingHighSurrogate(text.slice(0, mid))
    const bytes = measure(candidate)
    if (bytes !== null) {
      low = mid
      bestText = candidate
      bestBytes = bytes
    } else {
      high = mid - 1
    }
  }
  return { text: bestText, bytes: bestBytes }
}

function stripTrailingHighSurrogate(text: string): string {
  if (text.length === 0) return text
  const last = text.charCodeAt(text.length - 1)
  return last >= 0xd800 && last <= 0xdbff ? text.slice(0, -1) : text
}
