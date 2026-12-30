import { removalHandler, type RemovalEvent } from '../../favoriteJobs/requests'
import { favoriteRefresh } from '../../favoriteJobs/refresh'
import { amplifyFeedStore } from '../../feeds/amplifyFeedStore'
import { createRefreshFeedsHandler, type RefreshFeedsEvent } from '../../feeds/refreshFeeds'

const episodeLimit = Number(process.env.EPISODE_LIMIT)
if (!Number.isInteger(episodeLimit) || episodeLimit < 1) {
  throw new Error('EPISODE_LIMIT must be a positive integer (see refresh-feeds/resource.ts)')
}

const refresh = createRefreshFeedsHandler({ store: await amplifyFeedStore(), episodeLimit, afterRefresh: favoriteRefresh() })

const removal = removalHandler()

type Event = RefreshFeedsEvent & RemovalEvent

export const handler = (event: Event | null) => {
  const field = event?.fieldName ?? event?.info?.fieldName
  if (event && (field === 'requestAdRemoval' || field === 'adRemovalJobs')) return removal?.(event) ?? null
  return refresh(event)
}
