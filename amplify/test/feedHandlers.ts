import type { DirectoryGenre } from '../directory/genres'
import { createSearchPodcastsHandler } from '../directory/searchPodcasts'
import { createTopPodcastsHandler } from '../directory/topPodcasts'
import { createPublishedChaptersHandler } from '../episodeFiles/publishedChapters'
import { createTranscriptHandler } from '../episodeFiles/transcript'
import { createIngestFeedHandler } from '../feeds/ingestFeed'
import { createKeepEpisodeHandler } from '../feeds/keepEpisode'
import { createEditCategoryHandler, createOrganizePodcastHandler, type EditCategoryEvent, type OrganizePodcastEvent } from '../feeds/organizeLibrary'
import { createPreviewPodcastHandler } from '../feeds/previewPodcast'
import { createRefreshFeedsHandler } from '../feeds/refreshFeeds'
import { createSaveEpisodeStateHandler, type SaveEpisodeStateEvent } from '../feeds/saveEpisodeState'
import { createSaveSequenceHandler, type Sequence } from '../feeds/saveSequence'
import { createSearchEpisodesHandler } from '../feeds/searchEpisodes'
import { createSubscribeHandler } from '../feeds/subscribe'
import { createUnsubscribeHandler } from '../feeds/unsubscribe'
import { fakeFeedStore } from './fakes'

export function identityOf(sub: string) {
  return { sub, claims: { sub } }
}

export const firstListener = '00000000-0000-4000-8000-000000000001'

/**
 * The backend's handlers over one fake store: the `subscribe` mutation, the
 * background ingest the request table's stream triggers, and the refresher
 * (run hourly by the scheduler, and for one podcast by the `refreshPodcast`
 * mutation), the `unsubscribe` mutation, the search of one podcast's feed and
 * the keeping of an episode from it, an episode's published chapters and its
 * transcript, and the directory's search and charts.
 * The clock reads `now`, which a test may move on.
 */
export function feedHandlers({ episodeLimit = 100 } = {}) {
  const data = fakeFeedStore()
  const clock = { now: new Date('2026-11-14T09:00:00.000Z') }
  const now = () => clock.now
  const organizePodcast = createOrganizePodcastHandler(data.store)
  const editCategory = createEditCategoryHandler(data.store)
  const saveEpisodeState = createSaveEpisodeStateHandler(data.store)
  const saveSequence = createSaveSequenceHandler(data.store)
  const subscribeHandler = createSubscribeHandler({ store: data.store })
  const ingest = createIngestFeedHandler({ store: data.store, episodeLimit, now })
  const refresh = createRefreshFeedsHandler({ store: data.store, episodeLimit, now })
  const searchHandler = createSearchPodcastsHandler({ store: data.store })
  const topHandler = createTopPodcastsHandler({ store: data.store, now })
  const unsubscribeHandler = createUnsubscribeHandler({ store: data.store })
  const searchEpisodesHandler = createSearchEpisodesHandler({ store: data.store })
  const keepEpisodeHandler = createKeepEpisodeHandler({ store: data.store })
  const publishedChaptersHandler = createPublishedChaptersHandler({ store: data.store })
  const transcriptHandler = createTranscriptHandler({ store: data.store })
  const previewPodcastHandler = createPreviewPodcastHandler()

  return {
    data,
    clock,
    ingest,
    saveSequence: async (args: Sequence & { sourceRequestId?: string | null }, sub = firstListener) =>
      saveSequence({ identity: identityOf(sub), arguments: {
        sourceRequestId: (await data.store.getPodcast(args.podcastId))?.sourceRequestId, ...args,
      } }),
    saveEpisodeState: (args: SaveEpisodeStateEvent['arguments'], sub = firstListener) =>
      saveEpisodeState({ identity: identityOf(sub), arguments: args }),
    organizePodcast: (args: OrganizePodcastEvent['arguments'], sub = firstListener) =>
      organizePodcast({ identity: identityOf(sub), arguments: args }),
    editCategory: (args: EditCategoryEvent['arguments'], sub = firstListener) =>
      editCategory({ identity: identityOf(sub), arguments: args }),
    subscribe: (feedUrl: string, sub = firstListener) => subscribeHandler({ identity: identityOf(sub), arguments: { feedUrl } }),
    /** Delivers the stream's pending inserts to the background ingest, as Lambda does. */
    runBackground: () => ingest(data.takeStreamEvent()),
    /** Subscribes and lets the background step finish; returns the settled request. */
    async subscribeAndIngest(feedUrl: string, sub = firstListener) {
      const { requestId } = await subscribeHandler({ identity: identityOf(sub), arguments: { feedUrl } })
      await ingest(data.takeStreamEvent())
      return data.request(requestId!)!
    },
    /** The hourly run, as EventBridge Scheduler invokes it. */
    refreshAll: () => refresh({ source: 'tincan.hourly' }),
    /** The `refreshPodcast` mutation, as AppSync invokes its handler asynchronously. */
    refreshPodcast: (podcastId: string, sub = firstListener) => refresh({ identity: identityOf(sub), arguments: { podcastId } }),
    /** The `unsubscribe` mutation. */
    unsubscribe: (podcastId: string, sub = firstListener) => unsubscribeHandler({ identity: identityOf(sub), arguments: { podcastId } }),
    /** The `searchEpisodes` query: one podcast's whole feed, searched. */
    searchEpisodes: (podcastId: string, term: string, sub = firstListener) =>
      searchEpisodesHandler({ identity: identityOf(sub), arguments: { podcastId, term } }),
    /** The `keepEpisode` mutation. */
    keepEpisode: (podcastId: string, episodeId: string, sub = firstListener) =>
      keepEpisodeHandler({ identity: identityOf(sub), arguments: { podcastId, episodeId } }),
    /** The `publishedChapters` query: the chapters in the file an episode's feed points to. */
    publishedChapters: (episodeId: string, sub = firstListener) =>
      publishedChaptersHandler({ identity: identityOf(sub), arguments: { episodeId } }),
    /** The `transcript` query: the cues in the transcript an episode's feed points to. */
    transcript: (episodeId: string, sub = firstListener) => transcriptHandler({ identity: identityOf(sub), arguments: { episodeId } }),
    /** The `searchPodcasts` query. */
    search: (term: string, sub = firstListener) => searchHandler({ identity: identityOf(sub), arguments: { term } }),
    /** The `topPodcasts` query: one genre's chart, or with none the chart of all podcasts. */
    top: (genre?: DirectoryGenre, sub = firstListener) => topHandler({ identity: identityOf(sub), arguments: { genre } }),
    /** The `previewPodcast` query: fetches a public RSS feed without storing anything. */
    previewPodcast: (feedUrl: string) => previewPodcastHandler({ arguments: { feedUrl } }),
  }
}
