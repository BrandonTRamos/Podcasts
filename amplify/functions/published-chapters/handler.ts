import type { Schema } from '../../data/resource'
import { createPublishedChaptersHandler } from '../../episodeFiles/publishedChapters'
import { amplifyFeedStore } from '../../feeds/amplifyFeedStore'

const publishedChapters = createPublishedChaptersHandler({ store: await amplifyFeedStore() })

export const handler: Schema['publishedChapters']['functionHandler'] = (event) => publishedChapters(event)
