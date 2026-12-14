import { caller } from '../../data/identity'
import type { Schema } from '../../data/resource'
import { createPublishedChaptersHandler } from '../../episodeFiles/publishedChapters'
import { amplifyFeedStore } from '../../feeds/amplifyFeedStore'

export const handler: Schema['publishedChapters']['functionHandler'] = (event) => {
  const store = amplifyFeedStore(caller(event))
  return createPublishedChaptersHandler({ store })(event)
}
