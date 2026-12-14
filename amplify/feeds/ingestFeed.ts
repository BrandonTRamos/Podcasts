import { createHash } from 'node:crypto'
import { isListenerId } from '../data/listener'
import type { FeedHandlerOptions, PodcastRecord, SubscribeRequestRecord } from './feedStore'
import { withUrlsRedactedFromErrors } from './feedUrl'
import { type FeedVersion, fetchFeed } from './fetchFeed'
import { FEED_READER_VERSION, type ParsedFeed } from './parseFeed'
import { storeEpisodes } from './storeEpisodes'

/** The DynamoDB stream event for the subscribe-request table: only the fields used here. */
export interface SubscribeRequestStreamEvent {
  Records: { eventName?: string; dynamodb?: { Keys?: Record<string, { S?: string }> } }[]
}

/**
 * The background half of subscribing, run for each new subscribe request. It
 * fetches and checks the feed, and only if it is a real podcast feed adds the
 * podcast, so a bad feed leaves nothing in the library. It then marks the
 * request with the outcome and ingests the newest `episodeLimit` episodes, so a
 * feed carrying thousands of items is not ingested in full.
 *
 * Safe to run twice for a request: a settled request is not checked again, and
 * re-ingesting a subscribed one creates no duplicate episodes.
 */
export function createIngestFeedHandler({
  store,
  episodeLimit,
  now = () => new Date(),
}: FeedHandlerOptions) {
  async function ingest(request: SubscribeRequestRecord) {
    if (request.status === 'subscribed' && request.podcastId) {
      const podcast = await store.getPodcast(request.podcastId)
      if (podcast?.listenerId !== request.listenerId || podcast.feedUrl !== request.feedUrl) return
      if (podcast.sourceRequestId && podcast.sourceRequestId !== request.id) return
      // A retry after a failure part-way through ingesting episodes.
      const fetched = await fetchFeed(request.feedUrl)
      if (fetched.ok) await storeFeed(podcast, fetched)
      return
    }
    if (request.status !== 'pending') return

    const fetched = await fetchFeed(request.feedUrl)
    if (!fetched.ok) {
      await store.settleSubscribeRequest(request.id, { status: fetched.reason, podcastId: null })
      return
    }
    const podcast = await subscribeOnce(request, fetched).catch(async (error: unknown) => {
      await store.settleSubscribeRequest(request.id, { status: 'failed', podcastId: null })
      throw error
    })
    // A conditional create lost, but the winner is not yet visible. Leave the request pending for redelivery.
    if (!podcast) throw new Error('Subscription not yet available')
    if (podcast.sourceRequestId !== request.id) {
      await store.settleSubscribeRequest(request.id, { status: 'alreadySubscribed', podcastId: podcast.id })
      return
    }
    await store.settleSubscribeRequest(request.id, { status: 'subscribed', podcastId: podcast.id })
    await storeFeed(podcast, fetched)
  }

  async function subscribeOnce(request: SubscribeRequestRecord, fetched: { feed: ParsedFeed }) {
    // Also finds migrated podcasts that retained their original IDs.
    const existing = await store.findPodcastByFeedUrl(request.feedUrl, request.listenerId)
    if (existing) return existing
    // The feed index can lag. Competing inserts must also contend on one primary key.
    const id = createHash('sha256').update(request.listenerId).update('\0').update(request.feedUrl).digest('hex')
    const podcast = await store.createPodcast({
      id,
      sourceRequestId: request.id,
      listenerId: request.listenerId,
      feedUrl: request.feedUrl,
      ...fetched.feed.podcast,
      etag: null,
      lastModified: null,
      lastFetchedAt: now().toISOString(),
      lastFetchError: null,
      // Safe to record now: the feed's version is stored only after its episodes,
      // so until then every refresh reads the feed in full anyway.
      feedReaderVersion: FEED_READER_VERSION,
    })
    if (podcast) return podcast
    const winner = await store.getPodcast(id)
    return winner?.listenerId === request.listenerId && winner.feedUrl === request.feedUrl ? winner : null
  }

  /**
   * Stores the episodes, then remembers the feed's version so the first refresh
   * can ask whether it has changed. Only then: had storing failed part-way, a
   * refresh told "unchanged" would never add the episodes left out.
   */
  async function storeFeed(podcast: PodcastRecord, fetched: { feed: ParsedFeed; version: FeedVersion }) {
    await storeEpisodes(store, podcast, fetched.feed.episodes, episodeLimit)
    if (fetched.version.etag || fetched.version.lastModified) await store.updatePodcast(podcast.id, fetched.version)
  }

  return withUrlsRedactedFromErrors('ingestFeed', async (event: SubscribeRequestStreamEvent): Promise<void> => {
    for (const record of event.Records) {
      const id = record.dynamodb?.Keys?.id?.S
      if (record.eventName !== 'INSERT' || !id) continue
      const request = await store.getSubscribeRequest(id)
      if (request && isListenerId(request.listenerId)) await ingest(request)
    }
  })
}
