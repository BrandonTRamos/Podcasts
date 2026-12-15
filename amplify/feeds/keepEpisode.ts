import { listenerIdOf, type ListenerEvent } from '../data/listener'
import type { FeedStore } from './feedStore'
import { withUrlsRedactedFromErrors } from './feedUrl'
import { readArchive } from './archive'
import { episodeId, storeEpisode } from './storeEpisodes'

export interface KeepEpisodeEvent extends ListenerEvent {
  arguments: { podcastId: string; episodeId: string; ifMissing?: boolean | null }
}

export interface KeepEpisodeResult {
  outcome:
    | 'kept'
    /** The feed no longer lists the episode, or the podcast has left the library. */
    | 'notFound'
    | 'feedUnavailable'
}

/**
 * The `keepEpisode` mutation: stores one episode from a podcast's feed, found
 * by `searchEpisodes`, that the feed's newest (all that subscribing and
 * refreshing store) don't reach. From then on it is an episode like any other:
 * it plays, resumes, queues and downloads, and unsubscribing removes it.
 *
 * The feed is fetched again rather than the episode taken from the caller, so
 * what is stored is what the publisher lists, show notes included. Safe to
 * run again: an episode already stored is brought up to date, not duplicated.
 */
export function createKeepEpisodeHandler({ store }: { store: FeedStore }) {
  return withUrlsRedactedFromErrors(
    'keepEpisode',
    async (event: KeepEpisodeEvent): Promise<KeepEpisodeResult> => {
      const listenerId = listenerIdOf(event)
      const { podcastId, episodeId: wanted } = event.arguments
      const podcast = await store.getPodcast(podcastId)
      if (podcast?.listenerId !== listenerId || !wanted.startsWith(`${podcastId}:`)) return { outcome: 'notFound' }

      // A previous reach may have succeeded without its reply getting back to the phone.
      if (event.arguments.ifMissing) {
        const saved = await store.getEpisode(wanted)
        if (saved?.listenerId === listenerId && saved.podcastId === podcastId) return { outcome: 'kept' }
      }

      const fetched = await readArchive(store, podcast, { match: e => episodeId(podcastId, e.guid) === wanted, firstOnly: true })
      if (!fetched) return { outcome: 'feedUnavailable' }

      const episode = fetched.find(({ guid }) => episodeId(podcastId, guid) === wanted)
      if (!episode) return { outcome: 'notFound' }
      await storeEpisode(store, podcast, episode)
      const current = await store.getPodcast(podcastId)
      if (current?.listenerId !== listenerId || current.sourceRequestId !== podcast.sourceRequestId) {
        // A late insert may have missed both unsubscribe sweeps. Never delete a replacement's episode.
        if (!current) {
          const saved = await store.getEpisode(wanted)
          if (saved?.listenerId === listenerId && saved.podcastId === podcastId) await store.deleteEpisode(wanted)
        }
        return { outcome: 'notFound' }
      }
      return { outcome: 'kept' }
    },
  )
}
