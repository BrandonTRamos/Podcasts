import { listenerIdOf, type ListenerEvent } from '../data/listener'
import type { EpisodeRecord, FeedStore } from '../feeds/feedStore'
import { withUrlsRedactedFromErrors } from '../feeds/feedUrl'
import { fetchFile } from './fetchFile'

/**
 * How asking for a file an episode's feed points to ended. `none`: the
 * episode has no such file, no longer exists, or the file holds nothing
 * usable. `unavailable`: the file couldn't be fetched, was too large or took
 * too long; asking again may find it.
 */
export type EpisodeFileOutcome = 'found' | 'none' | 'unavailable'

export interface EpisodeFileEvent extends ListenerEvent {
  arguments: { episodeId: string }
}

/**
 * A query answering with what is read from a file an episode's feed points
 * to: its chapters, or its transcript. The browser can't fetch the file
 * itself, as most hosts don't allow it, so this does, each time it is asked:
 * nothing is kept. The file's address is a secret, as the feed's is, and is
 * never logged or answered with.
 *
 * Nothing is fetched for an episode without the file, and an address that
 * isn't http or https counts as none. What `read` gives is found unless it is
 * empty, and `fitsAnAnswer` (when given) can still make it unavailable.
 */
export function createEpisodeFileHandler<Item, Result>({
  query,
  store,
  addressOf,
  maxBytes,
  accept,
  read,
  fitsAnAnswer = () => true,
  answer,
}: {
  /** The query's name, as errors are logged under. */
  query: string
  store: FeedStore
  addressOf: (episode: EpisodeRecord) => string | null
  maxBytes: number
  accept: string
  read: (file: string) => Item[]
  fitsAnAnswer?: (items: Item[]) => boolean
  /** The query's answer: empty items unless found. */
  answer: (outcome: EpisodeFileOutcome, items: Item[]) => Result
}): (event: EpisodeFileEvent) => Promise<Result> {
  return withUrlsRedactedFromErrors(query, async (event: EpisodeFileEvent): Promise<Result> => {
    const listenerId = listenerIdOf(event)
    const episode = await store.getEpisode(event.arguments.episodeId)
    if (episode?.listenerId !== listenerId) return answer('none', [])
    const podcast = await store.getPodcast(episode.podcastId)
    if (podcast?.listenerId !== listenerId) return answer('none', [])
    const address = addressOf(episode)
    if (!address) return answer('none', [])
    const fetched = await fetchFile(address, { maxBytes, accept })
    if (!fetched.ok) return answer(fetched.reason === 'invalidUrl' ? 'none' : 'unavailable', [])
    const items = read(fetched.text)
    if (items.length === 0) return answer('none', [])
    return fitsAnAnswer(items) ? answer('found', items) : answer('unavailable', [])
  })
}
