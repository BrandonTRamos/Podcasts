/**
 * The listening changes that native code has made and stored on the phone
 * (`ChangesPlugin.swift`). It stores each as it happens, whether or not
 * JavaScript is running, where it outlasts the app and a restart of the phone.
 * One stays stored until JavaScript removes it.
 */
export interface NativeChanges {
  /** Every change stored, in the order they happened. They stay stored. */
  read(): Promise<StoredChanges>
  /** Removes these changes, by their IDs, and no others. Any already gone are passed over. */
  remove(options: { ids: string[] }): Promise<void>
  /** Removes every change, or only those to this podcast's episodes. */
  forget(options: { podcastId?: string }): Promise<void>
}

export interface StoredChanges {
  changes: StoredChange[]
  /** Why changes could not be read from the phone's storage or written to it, if that has happened since the last `read`. */
  problem?: string
}

/**
 * A change as it is stored. Those already on a phone must stay readable, so
 * what is here may be added to, but not changed: a new `kind` has all of
 * `AnyStoredChange`, and whatever else it needs (`docs/iphone/listening-changes.md`).
 * A kind that JavaScript doesn't know is left stored.
 */
export type StoredChange = StoredPosition

interface AnyStoredChange {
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
