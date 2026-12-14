import { caller } from '../../data/identity'
import type { Schema } from '../../data/resource'
import { amplifyFeedStore } from '../../feeds/amplifyFeedStore'
import { createKeepEpisodeHandler } from '../../feeds/keepEpisode'

export const handler: Schema['keepEpisode']['functionHandler'] = (event) => {
  const store = amplifyFeedStore(caller(event))
  return createKeepEpisodeHandler({ store })(event)
}
