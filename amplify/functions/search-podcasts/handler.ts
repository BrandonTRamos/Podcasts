import { caller } from '../../data/identity'
import type { Schema } from '../../data/resource'
import { createSearchPodcastsHandler } from '../../directory/searchPodcasts'
import { amplifyFeedStore } from '../../feeds/amplifyFeedStore'

export const handler: Schema['searchPodcasts']['functionHandler'] = (event) => {
  const store = amplifyFeedStore(caller(event))
  return createSearchPodcastsHandler({ store })(event)
}
