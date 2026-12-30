import { listenerIdOf, type ListenerEvent } from '../data/listener'
import type { FeedHandlerOptions, PodcastRecord } from './feedStore'
import { redactUrls, withUrlsRedactedFromErrors } from './feedUrl'
import { fetchFeed } from './fetchFeed'
import { FEED_READER_VERSION } from './parseFeed'
import { errorName, type AfterRefresh, type RefreshedRelease } from './refreshed'
import { episodeId, storeEpisodes } from './storeEpisodes'

/**
 * What the refresher is invoked with: the `refreshPodcast` mutation's event,
 * with its arguments (AppSync invokes it asynchronously), to refresh one
 * podcast; or the hourly schedule's event, with a fixed top-level marker
 * outside the arguments a listener can supply, to refresh every podcast.
 */
export interface RefreshFeedsEvent extends ListenerEvent {
  source?: string
  arguments?: { podcastId?: string | null }
}

/** Feeds fetched at once in an hourly run. */
const CONCURRENCY = 5

/**
 * Refreshes podcasts' feeds: every podcast on the hourly schedule, or one on
 * demand. Each feed is fetched with a conditional GET, so one the server says
 * is unchanged is written nothing. A changed feed's newest `episodeLimit`
 * episodes are stored (new ones added, changed ones updated in place), then its
 * podcast's details, version and refresh time.
 *
 * A podcast last read by an older feed reader (see `FEED_READER_VERSION`) is
 * fetched in full once, whatever its server says, and every stored episode the
 * feed lists is brought up to date, those kept from further back included.
 *
 * A feed that fails is recorded against its podcast and does not stop the
 * others. If storing a feed fails unexpectedly, the rest are still refreshed
 * and the run then fails, so the failure is seen.
 */
export function createRefreshFeedsHandler({
  store,
  episodeLimit,
  now = () => new Date(),
  afterRefresh,
}: FeedHandlerOptions & { afterRefresh?: AfterRefresh }) {
  async function refresh(podcast: PodcastRecord, releases: RefreshedRelease[]) {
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

    const stored = await storeEpisodes(store, podcast, fetched.feed.episodes, episodeLimit, { andOlderStored: behind })
    // A manual refresh can finish before the date index reflects its writes.
    if (afterRefresh && typeof podcast.favoriteOrder === 'number') {
      for (const episode of stored) {
        if (episode.publishedAt) releases.push({
          id: episodeId(podcast.id, episode.guid), podcastId: podcast.id, publishedAt: episode.publishedAt,
        })
      }
    }
    // Last, so a run that fails part-way leaves the old versions, and the next fetches the feed in full again.
    await store.updatePodcast(podcast.id, {
      ...fetched.feed.podcast,
      ...fetched.version,
      lastFetchedAt: now().toISOString(),
      lastFetchError: null,
      feedReaderVersion: FEED_READER_VERSION,
    })
  }

  /** Refreshes each podcast, a few at a time. Resolves once all are done; rejects then if any failed unexpectedly. */
  async function refreshEach(podcasts: PodcastRecord[], hourly: boolean) {
    const releases: RefreshedRelease[] = []
    let next = 0
    let failures = 0
    async function worker() {
      while (next < podcasts.length) {
        const podcast = podcasts[next++]
        try {
          await refresh(podcast, releases)
        } catch (error) {
          failures++
          console.error(`Refreshing podcast ${podcast.id} failed: ${redactUrls(String(error))}`)
          await store.updatePodcast(podcast.id, { lastFetchError: 'failed' }).catch(() => {})
        }
      }
    }
    await Promise.all(Array.from({ length: Math.min(CONCURRENCY, podcasts.length) }, worker))
    // Also reconcile missed work after 304s and partial failures. Ad preparation
    // must never mark a good feed as failed or expose an infrastructure error.
    if (afterRefresh) {
      try {
        const observed = podcasts.map(({ id, listenerId, favoriteOrder }) => ({ id, listenerId, favoriteOrder }))
        await afterRefresh(observed, releases, hourly)
      }
      catch (error) {
        console.error(`Favorite preparation failed: ${errorName(error)}`)
        // oxlint-disable-next-line preserve-caught-error -- Lambda would log the cause and its details.
        throw new Error('Favorite preparation unavailable')
      }
    }
    if (failures) throw new Error(`${failures} of ${podcasts.length} podcasts could not be refreshed`)
  }

  return withUrlsRedactedFromErrors('refreshFeeds', async (event: RefreshFeedsEvent | null): Promise<void> => {
    const podcastId = event?.arguments?.podcastId
    if (event?.arguments) {
      const listenerId = listenerIdOf(event)
      if (!podcastId) return
      const podcast = await store.getPodcast(podcastId)
      if (podcast?.listenerId === listenerId) await refreshEach([podcast], false)
      return
    }
    if (event?.source === 'tincan.hourly' && !('identity' in event) && !('arguments' in event)) {
      await refreshEach(await store.listPodcasts(), true)
    }
  })
}
