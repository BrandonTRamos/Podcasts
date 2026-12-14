import { caller } from '../../data/identity'
import { amplifyFeedStore } from '../../feeds/amplifyFeedStore'
import { createRefreshFeedsHandler, type RefreshFeedsEvent } from '../../feeds/refreshFeeds'

export function handler(event: RefreshFeedsEvent & { identity?: unknown }) {
  const store = amplifyFeedStore(caller(event))
  return createRefreshFeedsHandler({ store, episodeLimit: Number(process.env.EPISODE_LIMIT) })(event)
}
