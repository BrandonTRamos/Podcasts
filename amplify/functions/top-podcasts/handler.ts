import { caller } from '../../data/identity'
import type { Schema } from '../../data/resource'
import { type ChartCache, createTopPodcastsHandler } from '../../directory/topPodcasts'
import { amplifyFeedStore } from '../../feeds/amplifyFeedStore'

const charts: ChartCache = new Map()

export const handler: Schema['topPodcasts']['functionHandler'] = (event) => {
  const store = amplifyFeedStore(caller(event))
  return createTopPodcastsHandler({ store, kept: charts })(event)
}
