import { normaliseFeedUrl, withUrlsRedactedFromErrors } from './feedUrl'
import { type FetchFeedResult, fetchFeed } from './fetchFeed'
import type { ParsedFeed } from './parseFeed'
import { newestFirst } from './storeEpisodes'

export interface PreviewPodcastEvent {
  arguments: { feedUrl: string }
}

export type PreviewOutcome = 'found' | 'invalidUrl' | 'unreachable' | 'notAFeed'

export interface PreviewEpisode {
  guid: string
  title: string
  publishedAt: string | null
  durationSeconds: number | null
  enclosureUrl: string
  showNotes: string | null
}

export interface PreviewPodcast {
  title: string
  author: string | null
  artworkUrl: string | null
  description: string | null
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
  const title = titled ? podcast.title : ''
  const description = podcast.description !== null ? capText(podcast.description, PREVIEW_DESCRIPTION_LIMIT_BYTES) : null
  const newest = newestFirst(episodes).slice(0, PREVIEW_EPISODE_LIMIT)
  const baseEpisodes: PreviewEpisode[] = newest.map(({ guid, title: episodeTitle, publishedAt, durationSeconds, enclosureUrl }) => ({
    guid,
    title: episodeTitle,
    publishedAt,
    durationSeconds,
    enclosureUrl,
    showNotes: null,
  }))
  const basePayload: PreviewPodcastResult = {
    outcome: 'found',
    podcast: {
      title,
      author: podcast.author,
      artworkUrl: podcast.artworkUrl,
      description,
      episodes: baseEpisodes,
    },
  }

  let remainingJsonBytes = Math.max(0, PREVIEW_PAYLOAD_LIMIT_BYTES - jsonBytes(basePayload))
  const cappedEpisodes = baseEpisodes.map((episode, index): PreviewEpisode => {
    const rawNotes = newest[index].showNotes
    if (rawNotes === null || remainingJsonBytes <= 0) return episode
    const capped = capText(rawNotes, PREVIEW_SHOW_NOTES_LIMIT_BYTES, remainingJsonBytes + NULL_JSON_BYTES)
    if (!capped) return episode
    remainingJsonBytes = Math.max(0, remainingJsonBytes - Math.max(0, jsonBytes(capped) - NULL_JSON_BYTES))
    return { ...episode, showNotes: capped }
  })

  return {
    title,
    author: podcast.author,
    artworkUrl: podcast.artworkUrl,
    description,
    episodes: cappedEpisodes,
  }
}

function jsonBytes(value: unknown): number {
  return Buffer.byteLength(JSON.stringify(value), 'utf8')
}

function capText(text: string, maxUtf8Bytes: number, maxJsonBytes = Infinity): string {
  const fits = (value: string) =>
    Buffer.byteLength(value, 'utf8') <= maxUtf8Bytes && (maxJsonBytes === Infinity || jsonBytes(value) <= maxJsonBytes)
  if (fits(text)) return text

  let low = 0
  let high = text.length
  while (low < high) {
    const mid = (low + high + 1) >> 1
    const candidate = stripTrailingHighSurrogate(text.slice(0, mid))
    if (fits(candidate)) low = mid
    else high = mid - 1
  }
  return stripTrailingHighSurrogate(text.slice(0, low))
}

function stripTrailingHighSurrogate(text: string): string {
  if (text.length === 0) return text
  const last = text.charCodeAt(text.length - 1)
  return last >= 0xd800 && last <= 0xdbff ? text.slice(0, -1) : text
}
