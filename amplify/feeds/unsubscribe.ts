import { listenerIdOf, type ListenerEvent } from '../data/listener'
import type { FeedStore } from './feedStore'
import { redactUrls, withUrlsRedactedFromErrors } from './feedUrl'

export interface UnsubscribeEvent extends ListenerEvent {
  arguments: { podcastId: string }
}

/** Records deleted at once. */
const CONCURRENCY = 10

/**
 * The `unsubscribe` mutation: removes a podcast from the library, with its
 * episodes and their listening state (queue places included). Resolves true
 * once all of it is gone, including when it was gone already.
 *
 * The podcast goes last, so that one that fails part-way stays in the library
 * and unsubscribing again finishes the job. A last sweep then catches an
 * episode or state written meanwhile, by a refresh under way, say, or another
 * device saving its place. That sweep failing is logged, not reported: the
 * podcast has left the library, so there is nothing left to try again from.
 */
export function createUnsubscribeHandler({ store }: { store: FeedStore }) {
  async function removeEpisodesAndStates(podcastId: string, listenerId: string) {
    const [stateIds, episodeIds] = await Promise.all([
      store.listEpisodeStateIds(podcastId, listenerId),
      store.listEpisodeIds(podcastId, listenerId),
    ])
    const results = await Promise.allSettled([
      deleteEach(stateIds, (id) => store.deleteEpisodeState(id, listenerId, podcastId)),
      deleteEach(episodeIds, (id) => store.deleteEpisode(id)),
    ])
    const failed = results.find((result): result is PromiseRejectedResult => result.status === 'rejected')
    if (failed) throw failed.reason
  }

  return withUrlsRedactedFromErrors('unsubscribe', async (event: UnsubscribeEvent) => {
    const listenerId = listenerIdOf(event)
    const { podcastId } = event.arguments
    // Without an ID the data API drops the `podcastId` filter, and every episode and state would be listed and deleted.
    if (typeof podcastId !== 'string' || podcastId.trim() === '') throw new Error('unsubscribe needs a podcast ID')
    // Do not reveal whether an unavailable ID belongs to another listener.
    if ((await store.getPodcast(podcastId))?.listenerId !== listenerId) return true
    await removeEpisodesAndStates(podcastId, listenerId)
    await store.deletePodcast(podcastId)
    try {
      await removeEpisodesAndStates(podcastId, listenerId)
    } catch (error) {
      // The podcast is gone, so the listener can no longer ask again: report success, and log what was left.
      console.error(`Unsubscribe left records behind: ${redactUrls(String(error))}`)
    }
    return true
  })
}

/** Deletes each, a few at a time. Rejects, once those under way have finished, if any failed. */
async function deleteEach(ids: string[], remove: (id: string) => Promise<void>) {
  if (ids.length === 0) return
  let next = 0
  const failures: unknown[] = []
  async function worker() {
    while (next < ids.length && !failures.length) {
      const id = ids[next++]
      await remove(id).catch((error: unknown) => failures.push(error))
    }
  }
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, ids.length) }, worker))
  if (failures.length) throw failures[0]
}
