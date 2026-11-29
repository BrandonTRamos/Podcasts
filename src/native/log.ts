/**
 * The lines that native code writes for the playback log
 * (`PlaybackLogPlugin.swift`), as things happen, whether or not JavaScript is
 * running. Native code keeps each one until JavaScript says that it has
 * stored it.
 */
export interface NativeLog {
  /** Every line that native code still keeps, oldest first. Rejects if they can't be read just now. */
  read(): Promise<NativeLines>
  /** This device has stored the lines of this `log` up to this number, so native code can let go of them. */
  stored(options: { log: string; through: number }): Promise<void>
  /**
   * Calls the listener when there may be new lines, but never while the app
   * is in the background. Only a hint: lines may come without it, so also
   * read them as the page loads and as it shows again. Returns a function
   * that stops it.
   */
  onLines(listener: () => void): () => void
}

export interface NativeLines {
  /** Names the numbering. It changes if native code had to start its numbers again. */
  log: string
  lines: NativeLine[]
}

/** A line that holds no address, whatever happened. */
export interface NativeLine {
  /** Each is higher than the one before, across launches too. Unlike the time, it always says the order. */
  number: number
  /** When it happened, in milliseconds since 1970. */
  at: number
  text: string
  /** The ID of the episode it is about. Missing when it is about none. */
  episodeId?: string
}
