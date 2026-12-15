import type { Sequence } from '../amplify/feeds/saveSequence'
import type { NativeChanges, StoredChange, StoredSequence } from './native/changes'
import type { PlayerApp, Podcast } from './services'

/** One writer per subscription. Native audio may checkpoint while a save is in flight. */
export function createSequenceSync(
  journal: NativeChanges, app: PlayerApp, owner: () => string | undefined, reread: () => void,
) {
  let connected = true
  const forgotten = new Set<string>()
  const sending = new Map<string, string>()
  const latest = new Map<string, Sequence>()

  function current(listener: string, podcastId: string) {
    return connected && owner() === listener && !forgotten.has(podcastId)
  }

  async function cache(listener: string, sequence: Sequence, answering?: string) {
    const { podcastId, episodeId, position, state, changedAt } = sequence
    if (!current(listener, podcastId)) return
    await journal.reconcileSequence({
      owner: listener, answering,
      state: { podcastId, episodeId, position, at: Date.parse(changedAt), ...(state !== 'playing' && { sequenceState: state }) },
    })
  }

  async function send(change: StoredSequence) {
    const { owner: listener, podcastId, episodeId, position, at, id } = change
    if (!current(listener, podcastId) || sending.has(podcastId)) return
    sending.set(podcastId, id)
    try {
      const saved = await app.saveSequence({
        podcastId, episodeId, position, state: change.sequenceState ?? 'playing', changedAt: new Date(at).toISOString(),
      })
      if (sending.get(podcastId) !== id) return
      // A subscription can have delivered a newer change while the answer was in flight.
      const live = latest.get(podcastId)
      await cache(listener, live && live.changedAt > saved.changedAt ? live : saved, id)
    } catch {
      return // Leave it pending for the next read.
    } finally {
      if (sending.get(podcastId) === id) sending.delete(podcastId)
    }
    if (current(listener, podcastId)) reread()
  }

  return {
    receive(podcasts: Podcast[]) {
      const listener = owner()
      if (!listener) return
      for (const { id, sequence } of podcasts) {
        // Re-following the same feed can reuse the podcast ID. A fresh
        // subscription has no checkpoint, even if the old one had a clear.
        if (!sequence) {
          forgotten.delete(id)
          continue
        }
        if (!current(listener, id) || sequence.podcastId !== id ||
          (latest.get(id)?.changedAt ?? '') >= sequence.changedAt) continue
        latest.set(id, sequence)
        void cache(listener, sequence).then(() => {
          if (current(listener, id)) reread()
        }, () => latest.delete(id))
      }
    },
    sendPending(ordered: StoredChange[], keeping: Set<string>) {
      const seen = new Set<string>()
      for (const change of ordered) {
        if (change.kind !== 'sequence' || change.owner !== owner() || change.synced || seen.has(change.podcastId)) continue
        seen.add(change.podcastId)
        if (!keeping.has(change.episodeId)) void send(change)
      }
    },
    forget(id: string) {
      forgotten.add(id)
      sending.delete(id)
      latest.delete(id)
    },
    disconnect() { connected = false },
  }
}
