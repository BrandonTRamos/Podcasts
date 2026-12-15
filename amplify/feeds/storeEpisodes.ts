import { createHash } from 'node:crypto'
import { newestFirst } from '../data/latestEpisodes'
import type { EpisodeRecord, FeedStore, PodcastRecord } from './feedStore'
import type { ParsedEpisode } from './parseFeed'

/**
 * Stores the newest `limit` of a feed's episodes for a podcast: adds those not
 * yet stored and updates those the feed has changed (a new audio URL, say),
 * leaving the rest unwritten. Older items are left out, so a feed carrying
 * thousands is never ingested in full; with `andOlderStored`, those of them
 * already stored are updated too. Safe to run again after failing part-way.
 */
export async function storeEpisodes(
  store: FeedStore,
  podcast: PodcastRecord,
  episodes: ParsedEpisode[],
  limit: number,
  { andOlderStored = false } = {},
) {
  const sorted = newestFirst(episodes)
  for (const parsed of sorted.slice(0, limit)) await storeEpisode(store, podcast, parsed)
  if (!andOlderStored) return
  // Episodes kept from further back (see `keepEpisode.ts`), brought up to date too.
  const stored = new Set(await store.listEpisodeIds(podcast.id, podcast.listenerId))
  for (const parsed of sorted.slice(limit)) {
    if (stored.has(episodeId(podcast.id, parsed.guid))) await storeEpisode(store, podcast, parsed)
  }
}

/** Stores one of a feed's episodes: adds it if it is not yet stored, or updates it if the feed has changed it. */
export async function storeEpisode(store: FeedStore, podcast: PodcastRecord, parsed: ParsedEpisode) {
  const episode: EpisodeRecord = { id: episodeId(podcast.id, parsed.guid), podcastId: podcast.id, listenerId: podcast.listenerId, ...parsed }
  const existing = await store.getEpisode(episode.id)
  if (!existing) {
    try {
      await store.createEpisode(episode)
    } catch (error) {
      // Two phones may reach the same episode together, or retry a lost response.
      const winner = await store.getEpisode(episode.id)
      if (!winner || !sameEpisode(winner, episode)) throw error
    }
  } else if (existing.listenerId !== podcast.listenerId || existing.podcastId !== podcast.id) throw new Error('Episode ownership mismatch')
  else if (!sameEpisode(existing, episode)) await store.updateEpisode(episode)
}

/** Stable per podcast and GUID, whatever characters the GUID contains. */
export function episodeId(podcastId: string, guid: string): string {
  return `${podcastId}:${createHash('sha256').update(guid).digest('hex').slice(0, 32)}`
}

/** Every field but the ID, which is derived from two of them. Listed in full so a new field can't be missed. */
const compared: Record<Exclude<keyof EpisodeRecord, 'id'>, true> = {
  listenerId: true,
  podcastId: true,
  guid: true,
  title: true,
  publishedAt: true,
  durationSeconds: true,
  enclosureUrl: true,
  enclosureType: true,
  showNotes: true,
  chaptersUrl: true,
  transcriptUrl: true,
  transcriptKind: true,
}

function sameEpisode(a: EpisodeRecord, b: EpisodeRecord): boolean {
  return (Object.keys(compared) as (keyof typeof compared)[]).every((field) => a[field] === b[field])
}
