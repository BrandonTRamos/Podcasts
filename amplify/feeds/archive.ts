import { createHash } from 'node:crypto'
import { listenerIdOf, type ListenerEvent } from '../data/listener'
import type { FeedStore, PodcastRecord } from './feedStore'
import { normaliseFeedUrl, withUrlsRedactedFromErrors } from './feedUrl'
import { fetchFeed } from './fetchFeed'
import type { ParsedEpisode } from './parseFeed'
import type { FeedEpisode } from './searchEpisodes'
import { episodeId } from './storeEpisodes'

/** Only follow links supplied by the publisher of this listener's subscription. */
export async function readArchive(
  store: FeedStore,
  podcast: PodcastRecord,
  partial?: { match: (episode: ParsedEpisode) => boolean; firstOnly?: boolean },
): Promise<ParsedEpisode[] | null> {
  return walkArchive(store, podcast, (episode) => episode, partial)
}

async function walkArchive<T>(
  store: FeedStore,
  podcast: PodcastRecord,
  project: (episode: ParsedEpisode) => T,
  partial?: { match: (episode: ParsedEpisode) => boolean; firstOnly?: boolean },
): Promise<T[] | null> {
  const kept: T[] = []
  const seen = new Set<string>()
  const visited = new Set<string>()
  let url = normaliseFeedUrl(podcast.feedUrl)
  while (url) {
    if (visited.has(url)) break
    visited.add(url)
    const result = await fetchFeed(url, 'archive')
    const current = await store.getPodcast(podcast.id)
    if (current?.listenerId !== podcast.listenerId || current.feedUrl !== podcast.feedUrl ||
        current.sourceRequestId !== podcast.sourceRequestId) return null
    if (!result.ok) break
    for (const episode of result.feed.episodes) {
      if (seen.has(episode.guid)) continue
      seen.add(episode.guid)
      if (!partial) {
        kept.push(project(episode))
      } else if (partial.match(episode)) {
        kept.push(project(episode))
        // A single Add can finish as soon as it finds the requested episode.
        if (partial.firstOnly) return kept
      }
    }
    const link = result.feed.nextPage
    if (link === undefined) return kept
    url = link
  }
  // A failed continuation does not invalidate a match on a verified page.
  // A complete order (no predicate) must always fail closed.
  return partial && kept.length > 0 ? kept : null
}

export interface ArchiveEvent extends ListenerEvent {
  arguments: { podcastId: string; token?: string | null }
}

interface ArchivePage {
  episodes: FeedEpisode[]
  token: string | null
}

// Every continuation has to verify the entire publisher archive again. Use
// the same conservative response budget as transcripts, measured after JSON
// escaping. Reserve room for the wrapper, decimal offset and version token.
const PAGE_BYTES = 1024 * 1024
const ENVELOPE_BYTES = 128

function pageEnd(episodes: FeedEpisode[], offset: number, budget: number) {
  let bytes = ENVELOPE_BYTES
  let end = offset
  while (end < episodes.length) {
    bytes += Buffer.byteLength(JSON.stringify(episodes[end])) + 1
    // An individual item cannot be split. Always make progress on a long URL.
    if (bytes > budget && end > offset) break
    end++
  }
  return end
}

export function createArchiveHandler({ store, pageBytes = PAGE_BYTES }: { store: FeedStore; pageBytes?: number }) {
  return withUrlsRedactedFromErrors('episodeArchive', async (event: ArchiveEvent): Promise<ArchivePage> => {
    const listener = listenerIdOf(event)
    const { podcastId, token } = event.arguments
    const offset = token == null ? 0 : Number(token.split(':')[0])
    if (token != null && (!Number.isSafeInteger(offset) || offset <= 0)) throw new Error('Archive unavailable')
    const podcast = await store.getPodcast(podcastId)
    if (podcast?.listenerId !== listener) throw new Error('Archive unavailable')
    // Project each page immediately so multi-KB showNotes are not retained across pages.
    const all = await walkArchive(store, podcast, ({ guid, title, publishedAt, durationSeconds, enclosureUrl }) => ({
      id: episodeId(podcastId, guid), podcastId, title, publishedAt, durationSeconds, enclosureUrl,
    }))
    if (!all) throw new Error('Archive unavailable')
    if (token != null && offset >= all.length) throw new Error('Archive unavailable')
    const end = pageEnd(all, offset, pageBytes)
    const needsVersion = token != null || end < all.length
    const version = needsVersion ? hashArchiveVersion(podcast.sourceRequestId, all) : ''
    // Stateless pages. A publisher edit between requests must never silently drop a successor.
    if (token != null && token !== `${offset}:${version}`) throw new Error('Archive unavailable')
    return { episodes: all.slice(offset, end), token: end < all.length ? `${end}:${version}` : null }
  })
}

/** Streams the exact JSON representation of `[sourceRequestId, all]` into SHA-256 without allocating one huge string. */
function hashArchiveVersion(sourceRequestId: string | null | undefined, all: FeedEpisode[]): string {
  const hash = createHash('sha256')
  hash.update('[')
  hash.update(JSON.stringify(sourceRequestId ?? null))
  hash.update(',[')
  for (let i = 0; i < all.length; i++) {
    if (i > 0) hash.update(',')
    hash.update(JSON.stringify(all[i]))
  }
  hash.update(']]')
  return hash.digest('hex')
}
