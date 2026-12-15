import type { BookState } from '../books'

/**
 * The listening changes that native code has made and stored on the phone
 * (`ChangesPlugin.swift`). It stores each as it happens, whether or not
 * JavaScript is running, where it outlasts the app and a restart of the phone.
 * A pending change stays until JavaScript acknowledges it. A synced book
 * place stays available for offline playback without being sent again.
 */
export interface NativeChanges {
  adoptLegacy(options: { owner: string }): Promise<void>
  /** Only this listener's changes, oldest first. Rejects when storage is unavailable. */
  read(options: { owner?: string }): Promise<StoredChanges>
  /** Cache remote places atomically, leaving every pending change except the one answered intact. */
  reconcile(options: { owner: string; states: BookState[]; answering?: string }): Promise<void>
  reconcileSequence(options: { owner: string; state: SequenceState; answering?: string }): Promise<void>
  /** Removes these changes, by their IDs, and no others. Any already gone are passed over. */
  remove(options: { ids: string[] }): Promise<void>
  /** Removes only this listener's changes. Books are included at sign-out and on a switch after expiry. */
  forget(options: { owner: string; podcastId?: string; includeBooks?: boolean }): Promise<void>
}

export interface StoredChanges {
  changes: StoredChange[]
}

/**
 * A change as it is stored. Those already on a phone must stay readable, so
 * what is here may be added to, but not changed: a new `kind` has all of
 * `AnyStoredChange`, and whatever else it needs (`docs/iphone/listening-changes.md`).
 * A kind that JavaScript doesn't know is left stored.
 */
export type StoredChange = StoredPosition | EpisodeFinished | EpisodeTaken | StoredBook | StoredSequence | StoredSelection
  | (AnyStoredChange & { kind: 'reached' })

/** Latest complete place for one show. Only a sequence save can acknowledge it. */
export type SequenceState = Pick<StoredSequence, 'episodeId' | 'podcastId' | 'position' | 'at' | 'sequenceState' | 'subscription'>

export interface StoredSequence extends AnyStoredChange {
  subscription?: string
  synced?: boolean
  kind: 'sequence'
  sequenceState?: 'cleared' | 'caughtUp'
  owner: string
  position: number
}

/** Local playback mode only. An empty podcast ID means ordinary playback. */
export interface StoredSelection extends AnyStoredChange {
  kind: 'selection'
  owner: string
}

/** Empty episode fields keep this kind readable by earlier builds. Only the named owner receives it. */
export interface StoredBook extends AnyStoredChange, BookState {
  kind: 'book'
  synced?: boolean
  owner: string
}

interface AnyStoredChange {
  /** Absent only on unassigned records from earlier builds. */
  owner?: string
  /** Unlike any other change's, whichever run of the app stored it. */
  id: string
  /** When it happened, in whole milliseconds since 1970, by the phone's clock. */
  at: number
  episodeId: string
  podcastId: string
}

/** The listener's place moved here. One directly after another for the same episode replaces it. */
export interface StoredPosition extends AnyStoredChange {
  kind: 'position'
  /** Seconds from the start. */
  position: number
}

/** The episode played to its end, which was here. */
export interface EpisodeFinished extends AnyStoredChange {
  kind: 'finished'
  /** Seconds from the start. */
  position: number
}

/** Native code took the episode from the queue, as it started it or passed it over. */
export interface EpisodeTaken extends AnyStoredChange {
  kind: 'taken'
}
