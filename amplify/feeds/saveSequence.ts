import { listenerIdOf, type ListenerEvent } from '../data/listener'
import type { FeedStore } from './feedStore'
import { withUrlsRedactedFromErrors } from './feedUrl'

export type { Sequence } from './sequence'
import type { Sequence } from './sequence'

export interface SaveSequenceEvent extends ListenerEvent {
  arguments: Sequence & { sourceRequestId?: string | null }
}

export function createSaveSequenceHandler(store: FeedStore) {
  return withUrlsRedactedFromErrors('saveSequence', async (event: SaveSequenceEvent) => {
    const listener = listenerIdOf(event)
    const { sourceRequestId = null, ...input } = event.arguments
    const change = { ...input, changedAt: new Date(input.changedAt).toISOString() }
    const [show, episode] = await Promise.all([store.getPodcast(change.podcastId), store.getEpisodeParent(change.episodeId)])
    if (show?.listenerId !== listener || (show.sourceRequestId ?? null) !== sourceRequestId ||
      episode?.listenerId !== listener || episode.podcastId !== show.id ||
      !Number.isFinite(change.position) || change.position < 0) {
      throw new Error('Episode unavailable')
    }
    const saved = await store.saveSequence(listener, change, sourceRequestId)
    if (saved) return saved
    // Conditional failure can also mean unsubscribe. Never acknowledge a stale read.
    const podcast = await store.getPodcast(change.podcastId)
    if (podcast?.listenerId !== listener || (podcast.sourceRequestId ?? null) !== sourceRequestId ||
      !podcast.sequence || podcast.sequence.changedAt < change.changedAt) {
      throw new Error('Sequence unavailable')
    }
    return podcast.sequence
  })
}
