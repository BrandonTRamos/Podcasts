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
  store: FeedStore, podcast: PodcastRecord, partial?: { match: (episode: ParsedEpisode) => boolean; firstOnly?: boolean },
) {
  const episodes = new Map<string, ParsedEpisode>()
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
      if (!episodes.has(episode.guid)) episodes.set(episode.guid, episode)
    }
    // A single Add can finish as soon as it finds the requested episode.
    if (partial?.firstOnly && result.feed.episodes.some(partial.match)) return [...episodes.values()]
    const link = result.feed.nextPage
    if (link === undefined) return [...episodes.values()]
    url = link
  }
  // A failed continuation does not invalidate a match on a verified page.
  // A complete order (no predicate) must always fail closed.
  return partial && [...episodes.values()].some(partial.match) ? [...episodes.values()] : null
}

export interface ArchiveEvent extends ListenerEvent {
  arguments: { podcastId: string; token?: string | null }
}

interface ArchivePage {
  episodes: FeedEpisode[]
  token: string | null
}

export function createArchiveHandler({ store }: { store: FeedStore }) {
  return withUrlsRedactedFromErrors('episodeArchive', async (event: ArchiveEvent): Promise<ArchivePage> => {
    const listener = listenerIdOf(event)
    const { podcastId, token } = event.arguments
    const podcast = await store.getPodcast(podcastId)
    if (podcast?.listenerId !== listener) throw new Error('Archive unavailable')
    const archive = await readArchive(store, podcast)
    if (!archive) throw new Error('Archive unavailable')
    const all = archive.map(({ guid, title, publishedAt, durationSeconds, enclosureUrl }) => ({
      id: episodeId(podcastId, guid), podcastId, title, publishedAt, durationSeconds, enclosureUrl,
    }))
    // Stateless pages. A publisher edit between requests must never silently drop a successor.
    const version = createHash('sha256').update(JSON.stringify([podcast.sourceRequestId, all])).digest('hex')
    const offset = token == null ? 0 : Number(token.split(':')[0])
    if (token != null && (!Number.isSafeInteger(offset) || offset <= 0 || offset >= all.length ||
        token !== `${offset}:${version}`)) throw new Error('Archive unavailable')
    const end = offset + 250
    return { episodes: all.slice(offset, end), token: end < all.length ? `${end}:${version}` : null }
  })
}
