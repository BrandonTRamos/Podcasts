import { saveByDeviceTime } from '../data/conditions'
import { listenerIdOf, type ListenerEvent } from '../data/listener'
import type { EpisodeStateStore, FeedStore } from './feedStore'
import { withUrlsRedactedFromErrors } from './feedUrl'

export interface SaveEpisodeStateEvent extends ListenerEvent {
  arguments: {
    episodeId: string
    podcastId: string
    changedAt: string
    positionSeconds?: number | null
    played?: boolean | null
    queueOrder?: number | null
    addedAt?: string | null
  }
}

export function createSaveEpisodeStateHandler(store: EpisodeStateStore & Pick<FeedStore, 'getPodcast'>) {
  return withUrlsRedactedFromErrors('saveEpisodeState', async (event: SaveEpisodeStateEvent) => {
    const listenerId = listenerIdOf(event)
    const { episodeId: id, podcastId, positionSeconds, played, queueOrder, addedAt } = event.arguments
    // DynamoDB compares ISO strings lexically. Use the same UTC form as the phone.
    const changedAt = new Date(event.arguments.changedAt).toISOString()
    const [podcast, episode] = await Promise.all([store.getPodcast(podcastId), store.getEpisodeParent(id)])
    if (podcast?.listenerId !== listenerId || episode?.listenerId !== listenerId || episode.podcastId !== podcastId) {
      throw new Error('Episode unavailable')
    }
    // ADR 1. Omission preserves a field. Only queue and Recently Added can be cleared.
    const update = () => store.updateEpisodeState(listenerId, podcastId, {
      id, changedAt,
      ...(positionSeconds != null && { positionSeconds }),
      ...(played != null && { played }),
      ...(queueOrder !== undefined && { queueOrder }),
      ...(addedAt !== undefined && { addedAt }),
    })
    async function create() {
      const created = await store.createEpisodeState({
        id, listenerId, podcastId, changedAt, positionSeconds: positionSeconds ?? 0, played: played ?? false,
        ...(queueOrder != null && { queueOrder }),
        ...(addedAt != null && { addedAt }),
      })
      if (!created) return null
      // A first insert can land after unsubscribe's final sweep. Remove only
      // our own insert, never a change another device has made since.
      if ((await store.getPodcast(podcastId))?.listenerId !== listenerId) {
        await store.deleteEpisodeState(id, listenerId, podcastId, created.updatedAt)
        throw new Error('Episode unavailable')
      }
      return created
    }
    async function readWinner() {
      const winner = await store.getEpisodeState(id)
      // A failed condition might be an ownership mismatch or a stale read.
      // Acknowledge a loss only after seeing this listener's newer change.
      if (winner?.listenerId !== listenerId || winner.podcastId !== podcastId ||
        !winner.changedAt || !(Date.parse(winner.changedAt) > Date.parse(changedAt))) {
        throw new Error('Listening state unavailable')
      }
      return winner
    }
    return saveByDeviceTime(update, create, readWinner)
  })
}
