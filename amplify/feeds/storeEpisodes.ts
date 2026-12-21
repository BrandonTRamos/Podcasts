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
  await storeEach(sorted.slice(0, limit), (parsed) => storeEpisode(store, podcast, parsed))
  if (!andOlderStored || sorted.length <= limit) return
  // Episodes kept from further back (see `keepEpisode.ts`), brought up to date too.
  const stored = new Set(await store.listEpisodeIds(podcast.id, podcast.listenerId))
  const older = sorted.slice(limit).filter((parsed) => stored.has(episodeId(podcast.id, parsed.guid)))
  await storeEach(older, (parsed) => storeEpisode(store, podcast, parsed))
}

async function storeEach<T>(items: T[], run: (item: T) => Promise<void>) {
  if (items.length === 0) return
  let next = 0
  let firstError: unknown
  let failed = false
  async function worker() {
    while (!failed && next < items.length) {
      const item = items[next++]
      try {
        await run(item)
      } catch (error) {
        if (!failed) {
          failed = true
          firstError = error
        }
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, items.length) }, worker))
  if (failed) throw firstError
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

const COMPARED_FIELDS = Object.keys(compared) as (keyof typeof compared)[]

function sameEpisode(a: EpisodeRecord, b: EpisodeRecord): boolean {
  return COMPARED_FIELDS.every((field) => a[field] === b[field])
}
