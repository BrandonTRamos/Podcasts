import { createHash } from 'node:crypto'
import { newestFirst } from '../data/latestEpisodes'
import type { EpisodeRecord, FeedStore, PodcastRecord } from './feedStore'
import type { ParsedEpisode } from './parseFeed'

/** Episodes fetched/written at once for one podcast. */
const CONCURRENCY = 5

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
  const newest = sorted.slice(0, limit)
  await storeEach(store, podcast, newest)
  if (!andOlderStored || sorted.length <= limit) return newest
  // Episodes kept from further back (see `keepEpisode.ts`), brought up to date too.
  const stored = new Set(await store.listEpisodeIds(podcast.id, podcast.listenerId))
  const older = sorted.slice(limit).filter((parsed) => stored.has(episodeId(podcast.id, parsed.guid)))
  await storeEach(store, podcast, older)
  return newest
}

function record(podcast: PodcastRecord, parsed: ParsedEpisode): EpisodeRecord {
  return { id: episodeId(podcast.id, parsed.guid), podcastId: podcast.id, listenerId: podcast.listenerId, ...parsed }
}

async function storeEach(store: FeedStore, podcast: PodcastRecord, items: ParsedEpisode[]) {
  for (let i = 0; i < items.length; i += CONCURRENCY) {
    const batch = items.slice(i, i + CONCURRENCY).map(item => record(podcast, item))
    const ids = batch.map(episode => episode.id)
    const existing = store.getEpisodes && ids.length > 1
      ? await store.getEpisodes(ids)
      : await Promise.all(ids.map(id => store.getEpisode(id)))
    // Settle every write already started before reporting a partial failure.
    const results = await Promise.allSettled(batch.map((episode, index) => storeIfChanged(store, episode, existing[index])))
    for (const result of results) if (result.status === 'rejected') throw result.reason
  }
}

/** A single Add uses the same comparison as a feed refresh. */
export async function storeEpisode(store: FeedStore, podcast: PodcastRecord, parsed: ParsedEpisode) {
  const episode = record(podcast, parsed)
  await storeIfChanged(store, episode, await store.getEpisode(episode.id))
}

async function storeIfChanged(store: FeedStore, episode: EpisodeRecord, existing: EpisodeRecord | null) {
  if (!existing) {
    try {
      await store.createEpisode(episode)
    } catch (error) {
      // Two phones may reach the same episode together, or retry a lost response.
      const winner = await store.getEpisode(episode.id)
      if (!winner || !sameEpisode(winner, episode)) throw error
    }
  } else if (existing.id !== episode.id || existing.listenerId !== episode.listenerId || existing.podcastId !== episode.podcastId) throw new Error('Episode ownership mismatch')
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

const COMPARED_FIELDS = Object.keys(compared) as (keyof typeof compared)[]

function sameEpisode(a: EpisodeRecord, b: EpisodeRecord): boolean {
  return COMPARED_FIELDS.every((field) => a[field] === b[field])
}
