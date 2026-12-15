import type { Sequence } from '../amplify/feeds/saveSequence'
import type { NativeChanges, StoredChange, StoredSequence } from './native/changes'
import type { PlayerApp, Podcast } from './services'

/** One writer per subscription. Native audio may checkpoint while a save is in flight. */
export function createSequenceSync(
  journal: NativeChanges, app: PlayerApp, owner: () => string | undefined, reread: () => void,
  previous: Podcast[], discard: (id: string) => void,
) {
  let connected = true
  // No list yet is different from an authoritative empty library.
  const subscriptions = new Map(previous.map(p => [p.id, p.sourceRequestId]))
  let received = false
  const sending = new Map<string, string>()
  const latest = new Map<string, Sequence>()

  function current(listener: string, podcastId: string) {
    return connected && owner() === listener && received && subscriptions.has(podcastId)
  }

  async function cache(listener: string, sequence: Sequence, answering?: string) {
    const { podcastId, episodeId, position, state, changedAt } = sequence
    if (!current(listener, podcastId)) return
    await journal.reconcileSequence({
      owner: listener, answering,
      state: { podcastId, episodeId, position, subscription: subscriptions.get(podcastId) ?? '',
        at: Date.parse(changedAt), ...(state !== 'playing' && { sequenceState: state }) },
    })
  }

  async function send(change: StoredSequence) {
    const { owner: listener, podcastId, episodeId, position, at, id } = change
    if (!current(listener, podcastId) || sending.has(podcastId)) return
    sending.set(podcastId, id)
    try {
      const saved = await app.saveSequence({
        sourceRequestId: subscriptions.get(podcastId),
        podcastId, episodeId, position, state: change.sequenceState ?? 'playing', changedAt: new Date(at).toISOString(),
      })
      if (sending.get(podcastId) !== id) return
      // A subscription can have delivered a newer change while the answer was in flight.
      const live = latest.get(podcastId)
      const winner = live && live.changedAt > saved.changedAt ? live : saved
      await cache(listener, winner, id)
      if (sending.get(podcastId) === id && (latest.get(podcastId)?.changedAt ?? '') < winner.changedAt) {
        latest.set(podcastId, winner)
      }
    } catch {
      return // Leave it pending for the next read.
    } finally {
      if (sending.get(podcastId) === id) sending.delete(podcastId)
    }
    if (current(listener, podcastId)) reread()
  }

  return {
    subscription(id: string) {
      return subscriptions.has(id) ? subscriptions.get(id) ?? '' : undefined
    },
    // Web storage can be evicted independently of the native journal. Never
    // relabel a pending decision with the next subscription's request ID.
    staleSubscriptions(changes: StoredChange[]) {
      const stale = new Set<string>()
      for (const change of changes) {
        if (change.kind !== 'sequence' || change.owner !== owner() || change.subscription === undefined) continue
        const { podcastId, subscription } = change
        if (!received) subscriptions.set(podcastId, subscription || null)
        else if (!subscriptions.has(podcastId) || (subscriptions.get(podcastId) ?? '') !== subscription) {
          stale.add(podcastId)
        }
      }
      for (const id of stale) {
        discard(id)
        // If the first live answer preceded the journal read, it may have
        // deferred to an old pending change. Reapply it after forgetting.
        const winner = latest.get(id)
        const listener = owner()
        if (winner && listener) void cache(listener, winner).then(reread, () => latest.delete(id))
      }
      return stale
    },
    receive(podcasts: Podcast[]) {
      const listener = owner()
      if (!listener) return
      const next = new Map(podcasts.map(p => [p.id, p]))
      let changed = !received
      received = true
      for (const [id, source] of subscriptions) {
        const replacement = next.get(id)
        // Records cached before the client selected sourceRequestId have
        // no generation. Adopt the first known value without losing progress.
        if (replacement && (source === undefined || replacement.sourceRequestId === undefined || source === replacement.sourceRequestId)) continue
        this.forget(id)
        discard(id)
        changed = true
      }
      for (const { id, sequence, sourceRequestId } of podcasts) {
        subscriptions.set(id, sourceRequestId)
        if (!sequence) continue
        if (!current(listener, id) || sequence.podcastId !== id ||
          (latest.get(id)?.changedAt ?? '') >= sequence.changedAt) continue
        latest.set(id, sequence)
        void cache(listener, sequence).then(() => {
          if (current(listener, id)) reread()
        }, () => latest.delete(id))
      }
      if (changed) reread()
    },
    sendPending(ordered: StoredChange[], keeping: Set<string>) {
      const seen = new Set<string>()
      for (const change of ordered) {
        if (change.kind !== 'sequence' || change.owner !== owner() || change.synced || seen.has(change.podcastId)) continue
        // An older keep backs only its own history. A later owned episode
        // can win now. Retrying the older change still uses its original time.
        const blocked = keeping.has(change.episodeId)
        const saved = latest.get(change.podcastId)
        // A clear targets the show. If the current episode isn't owned yet,
        // anchor the tombstone to the last verified episode, retaining the clear time.
        if (blocked && !(change.sequenceState === 'cleared' && saved)) continue
        seen.add(change.podcastId)
        void send(blocked && saved ? { ...change, episodeId: saved.episodeId, position: saved.position } : change)
      }
    },
    forget(id: string) {
      subscriptions.delete(id)
      sending.delete(id)
      latest.delete(id)
    },
    disconnect() { connected = false },
  }
}
