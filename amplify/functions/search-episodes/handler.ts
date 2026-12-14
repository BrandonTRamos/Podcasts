import { caller } from '../../data/identity'
import type { Schema } from '../../data/resource'
import { amplifyFeedStore } from '../../feeds/amplifyFeedStore'
import { createSearchEpisodesHandler } from '../../feeds/searchEpisodes'

export const handler: Schema['searchEpisodes']['functionHandler'] = (event) => {
  const store = amplifyFeedStore(caller(event))
  return createSearchEpisodesHandler({ store })(event)
}
