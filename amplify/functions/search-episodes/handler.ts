import type { Schema } from '../../data/resource'
import { amplifyFeedStore } from '../../feeds/amplifyFeedStore'
import { createArchiveHandler } from '../../feeds/archive'
import { createSearchEpisodesHandler } from '../../feeds/searchEpisodes'

const store = await amplifyFeedStore()
const search = createSearchEpisodesHandler({ store })
const archive = createArchiveHandler({ store })

type Event = Parameters<Schema['searchEpisodes']['functionHandler'] | Schema['episodeArchive']['functionHandler']>[0]

export function handler({ identity, arguments: args }: Event) {
  return 'term' in args
    ? search({ identity, arguments: args })
    : archive({ identity, arguments: args })
}
