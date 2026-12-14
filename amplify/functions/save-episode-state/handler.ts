import type { Schema } from '../../data/resource'
import { amplifyFeedStore } from '../../feeds/amplifyFeedStore'
import { createSaveEpisodeStateHandler } from '../../feeds/saveEpisodeState'

const save = createSaveEpisodeStateHandler(await amplifyFeedStore())

export const handler: Schema['saveEpisodeState']['functionHandler'] = (event) => save(event)
