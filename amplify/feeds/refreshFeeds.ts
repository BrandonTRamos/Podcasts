import type { FeedHandlerOptions, PodcastRecord } from './feedStore'
import { withUrlsRedactedFromErrors } from './feedUrl'
import { fetchFeed } from './fetchFeed'
import { FEED_READER_VERSION } from './parseFeed'
import { storeEpisodes } from './storeEpisodes'

export interface RefreshFeedsEvent {
  arguments: { podcastId: string }
}

export function createRefreshFeedsHandler({
  store,
  episodeLimit,
  now = () => new Date(),
}: FeedHandlerOptions) {
  async function refresh(podcast: PodcastRecord) {
    // A podcast last read by an older feed reader is read in full, so its stored episodes gain what is now taken.
    const behind = (podcast.feedReaderVersion ?? 0) < FEED_READER_VERSION
    const since = behind ? { etag: null, lastModified: null } : { etag: podcast.etag, lastModified: podcast.lastModified }
    const fetched = await fetchFeed(podcast.feedUrl, since)

    if (!fetched.ok) {
      // Recorded once: a feed that keeps failing the same way is not written every hour.
      if (podcast.lastFetchError !== fetched.reason) {
        await store.updatePodcast(podcast.id, { lastFetchError: fetched.reason })
      }
      return
    }

    if (!fetched.changed) {
      // Nothing was fetched in full, so `lastFetchedAt` stays; only a recorded failure is cleared.
      if (podcast.lastFetchError !== null) await store.updatePodcast(podcast.id, { lastFetchError: null })
      return
    }

    await storeEpisodes(store, podcast.id, fetched.feed.episodes, episodeLimit, { andOlderStored: behind })
    // Last, so a run that fails part-way leaves the old versions, and the next fetches the feed in full again.
    await store.updatePodcast(podcast.id, {
      ...fetched.feed.podcast,
      ...fetched.version,
      lastFetchedAt: now().toISOString(),
      lastFetchError: null,
      feedReaderVersion: FEED_READER_VERSION,
    })
  }

  return withUrlsRedactedFromErrors('refreshFeeds', async (event: RefreshFeedsEvent): Promise<void> => {
    const podcastId = event?.arguments?.podcastId
    if (!podcastId?.trim()) throw new Error('Missing podcast ID')
    const podcast = await store.getPodcast(podcastId)
    if (!podcast) return
    try {
      await refresh(podcast)
    } catch {
      await store.updatePodcast(podcast.id, { lastFetchError: 'failed' })
      throw new Error('Refresh failed')
    }
  })
}
