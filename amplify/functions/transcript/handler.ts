import type { Schema } from '../../data/resource'
import { createTranscriptHandler } from '../../episodeFiles/transcript'
import { amplifyFeedStore } from '../../feeds/amplifyFeedStore'

const transcript = createTranscriptHandler({ store: await amplifyFeedStore() })

export const handler: Schema['transcript']['functionHandler'] = (event) => transcript(event)
