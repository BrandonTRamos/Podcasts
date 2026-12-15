import type { Schema } from '../../data/resource'
import { amplifyFeedStore } from '../../feeds/amplifyFeedStore'
import { createSaveEpisodeStateHandler } from '../../feeds/saveEpisodeState'
import { createSaveSequenceHandler } from '../../feeds/saveSequence'

const store = await amplifyFeedStore()
const save = createSaveEpisodeStateHandler(store)
const saveSequence = createSaveSequenceHandler(store)

type Event = Parameters<Schema['saveEpisodeState']['functionHandler'] | Schema['saveSequence']['functionHandler']>[0]

export function handler({ identity, arguments: args }: Event) {
  return 'state' in args ? saveSequence({ identity, arguments: args }) : save({ identity, arguments: args })
}
