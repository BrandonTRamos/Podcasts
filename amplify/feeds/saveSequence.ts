import { listenerIdOf, type ListenerEvent } from '../data/listener'
import type { FeedStore } from './feedStore'
import { withUrlsRedactedFromErrors } from './feedUrl'

export interface Sequence {
  podcastId: string
  episodeId: string
  position: number
  state: 'playing' | 'caughtUp' | 'cleared'
  changedAt: string
}

export interface SaveSequenceEvent extends ListenerEvent {
  arguments: Sequence
}

export function createSaveSequenceHandler(store: FeedStore) {
  return withUrlsRedactedFromErrors('saveSequence', async (event: SaveSequenceEvent) => {
    const listener = listenerIdOf(event)
    const change = { ...event.arguments, changedAt: new Date(event.arguments.changedAt).toISOString() }
    const [show, episode] = await Promise.all([store.getPodcast(change.podcastId), store.getEpisodeParent(change.episodeId)])
    if (show?.listenerId !== listener || episode?.listenerId !== listener || episode.podcastId !== show.id ||
      !Number.isFinite(change.position) || change.position < 0) {
      throw new Error('Episode unavailable')
    }
    const saved = await store.saveSequence(listener, change)
    if (saved) return saved
    // Conditional failure can also mean unsubscribe. Never acknowledge a stale read.
    const podcast = await store.getPodcast(change.podcastId)
    if (podcast?.listenerId !== listener || !podcast.sequence || podcast.sequence.changedAt < change.changedAt) {
      throw new Error('Sequence unavailable')
    }
    return podcast.sequence
  })
}
