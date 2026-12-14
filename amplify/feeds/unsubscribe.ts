import type { FeedStore } from './feedStore'
import { withUrlsRedactedFromErrors } from './feedUrl'

export interface UnsubscribeEvent {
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
 * and unsubscribing again finishes the job. A deletion marker prevents new
 * child writes during both sweeps. A final sweep failure is logged: the
 * podcast has left the library, so there is nothing left to try again from.
 */
export function createUnsubscribeHandler({ store }: { store: FeedStore }) {
  async function removeEpisodesAndStates(podcastId: string) {
    await deleteEach(await store.listEpisodeStateIds(podcastId), (id) => store.deleteEpisodeState(id))
    await deleteEach(await store.listEpisodeIds(podcastId), (id) => store.deleteEpisode(id))
  }

  const remove = withUrlsRedactedFromErrors('unsubscribe', async (podcastId: string) => {
    if (!await store.beginDelete(podcastId)) return true
    await removeEpisodesAndStates(podcastId)
    await store.deletePodcast(podcastId)
    try {
      await removeEpisodesAndStates(podcastId)
    } catch {
      // The podcast is gone, so the listener can no longer ask again: report success, and flag the interruption.
      console.error('Unsubscribe cleanup interrupted')
    }
    return true
  })
  return async ({ arguments: { podcastId } }: UnsubscribeEvent) => {
    if (typeof podcastId !== 'string' || podcastId.trim() === '') throw new Error('unsubscribe needs a podcast ID')
    return remove(podcastId)
  }
}

/** Deletes each, a few at a time. Rejects, once those under way have finished, if any failed. */
async function deleteEach(ids: string[], remove: (id: string) => Promise<void>) {
  const waiting = [...ids]
  const failures: unknown[] = []
  async function worker() {
    for (let id = waiting.shift(); id !== undefined && !failures.length; id = waiting.shift()) {
      await remove(id).catch((error: unknown) => failures.push(error))
    }
  }
  await Promise.all(Array.from({ length: CONCURRENCY }, worker))
  if (failures.length) throw failures[0]
}
