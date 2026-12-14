import { caller } from '../../data/identity'
import type { Schema } from '../../data/resource'
import { createTranscriptHandler } from '../../episodeFiles/transcript'
import { amplifyFeedStore } from '../../feeds/amplifyFeedStore'

export const handler: Schema['transcript']['functionHandler'] = (event) => {
  const store = amplifyFeedStore(caller(event))
  return createTranscriptHandler({ store })(event)
}
