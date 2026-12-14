import type { Schema } from '../../data/resource'
import { amplifyFeedStore } from '../../feeds/amplifyFeedStore'
import { createEditCategoryHandler, createOrganizePodcastHandler } from '../../feeds/organizeLibrary'

const store = await amplifyFeedStore()
const editCategory = createEditCategoryHandler(store)
const organizePodcast = createOrganizePodcastHandler(store)

type Event = Parameters<Schema['editCategory']['functionHandler'] | Schema['organizePodcast']['functionHandler']>[0]

export function handler({ identity, arguments: args }: Event) {
  return 'podcastId' in args
    ? organizePodcast({ identity, arguments: args })
    : editCategory({ identity, arguments: args })
}
