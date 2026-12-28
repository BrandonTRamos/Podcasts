import type { BookState } from '../books'
import type { NativeChanges, StoredChange } from '../native/changes'

export type NewChange = StoredChange extends infer Change ? (Change extends StoredChange ? Omit<Change, 'id'> : never) : never

/** Stands in for `ChangesPlugin.swift` and the file behind it, which outlasts the app. Answers a tick later, as native code does. */
export class FakeNativeChanges {
  /** What is stored, oldest first. */
  stored: StoredChange[] = []
  episodeOwner?: string
  detachSequence?: (podcastId: string) => void
  adopted?: (owner: string, state: BookState) => void
  /** Removing changes fails, as with no room to write to. */
  refuseRemoving = false
  /** What is stored can't be read, as before the phone is first unlocked. */
  refuseReading = false
  reads = 0
  #made = 0
  #heldReads: (() => void)[] | null = null

  /** From now on, what is read is answered only on `releaseReads`, as when JavaScript is stopped meanwhile. */
  holdReads() {
    this.#heldReads = []
  }

  releaseReads() {
    const held = this.#heldReads ?? []
    this.#heldReads = null
    held.forEach((answer) => answer())
  }

  /** Native code stores a change. */
  store(change: NewChange) {
    const owner = change.owner ?? this.episodeOwner
    if (change.kind === 'sequence') {
      const previous = this.stored.findLast(c => c.kind === 'sequence' && c.owner === owner && c.podcastId === change.podcastId)
      if (previous?.kind === 'sequence') {
        if (!change.synced && !previous.synced) change.at = Math.max(change.at, previous.at + 1)
        if (previous.synced || change.synced ||
          (previous.episodeId === change.episodeId && previous.sequenceState === change.sequenceState)) {
          this.stored = this.stored.filter(c => c !== previous)
        }
      }
    } else if (change.kind === 'selection') {
      this.stored = this.stored.filter(old => old.kind !== 'selection' || old.owner !== owner)
    }
    const prior = this.stored.findLastIndex((c) => c.kind !== 'selection' && c.kind !== 'sequence')
    const last = this.stored[prior]
    if (last?.kind === 'position' && last.owner === owner && last.episodeId === change.episodeId && change.kind === 'position') {
      this.stored.splice(prior, 1)
    }
    this.stored.push({ owner, ...change, id: `change-${++this.#made}` })
  }

  /** The stored changes as one page sees them, until that page is no longer open. */
  forPage(page: { open: boolean }): NativeChanges {
    const answer = async <T>(act: () => T): Promise<T> => (page.open ? act() : new Promise<T>(() => {}))
    return {
      adoptLegacy: ({ owner }) => answer(() => {
        if (this.refuseReading) throw new Error('Not read')
        for (const change of this.stored) if (change.owner === undefined) change.owner = owner
      }),
      read: ({ owner }) =>
        answer(() => {
          this.reads++
          if (this.refuseReading) throw new Error('Not read')
          const visible = this.stored.filter((change) => owner && change.owner === owner)
          return { changes: visible.map((change) => ({ ...change })) }
        }).then(async (read) => {
          if (this.#heldReads) await new Promise<void>((resolve) => this.#heldReads!.push(resolve))
          return read
        }),
      reconcileSequence: ({ owner, state, answering }) => answer(() => {
        if (this.refuseReading || this.refuseRemoving) throw new Error('Not saved')
        if (this.episodeOwner !== owner) return
        const previous = this.stored.findLast(c => c.kind === 'sequence' && c.owner === owner && c.podcastId === state.podcastId)
        if (answering && previous?.id !== answering) {
          this.stored = this.stored.filter(c => c.owner !== owner || c.podcastId !== state.podcastId || c.id !== answering)
          return
        }
        if (!answering && previous?.kind === 'sequence' && (!previous.synced || previous.at >= state.at)) return
        this.store({ kind: 'sequence', owner, ...state, synced: true })
        if (previous?.kind !== 'sequence' || previous.at !== state.at || previous.episodeId !== state.episodeId ||
          previous.position !== state.position || previous.sequenceState !== state.sequenceState) this.detachSequence?.(state.podcastId)
      }),
      reconcile: ({ owner, states, answering }) =>
        answer(() => {
          if (this.refuseReading || this.refuseRemoving) throw new Error('Not saved')
          for (const state of states) {
            const same = (c: StoredChange) => c.kind === 'book' && c.owner === owner && c.bookId === state.bookId
            if (answering && !this.stored.some((c) => same(c) && c.id === answering)) continue
            this.stored = this.stored.filter((c) => c.id !== answering)
            const previous = this.stored.findLast(same)
            if (previous?.kind === 'book' && (!previous.synced || previous.at > state.at)) continue
            if (!answering && previous?.kind === 'book' && previous.at === state.at &&
              previous.position === state.position && previous.finished === state.finished) continue
            this.stored = this.stored.filter((c) => !same(c))
            this.store({ kind: 'book', owner, episodeId: '', podcastId: '', ...state, synced: true })
            this.adopted?.(owner, state)
          }
        }),
      remove: ({ ids }) =>
        answer(() => {
          if (this.refuseRemoving) throw new Error('Not removed')
          this.stored = this.stored.filter(({ id }) => !ids.includes(id))
        }),
      forget: ({ owner, podcastId, includeBooks }) =>
        answer(() => {
          if (this.refuseRemoving || this.refuseReading) throw new Error('Not forgotten')
          this.stored = this.stored.filter((change) => change.owner !== owner ||
            (!includeBooks && change.kind === 'book') || (podcastId !== undefined && change.podcastId !== podcastId))
        }),
    }
  }
}
