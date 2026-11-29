import type { DownloadFailure, Episode } from '../services'

/**
 * Native downloads (`DownloadsPlugin.swift`). iOS does the fetching, which
 * carries on while JavaScript is stopped and while the app isn't running at
 * all. Native code keeps what there is to know of each download, on the phone.
 *
 * Each call answers with the state once it has been taken up. It rejects if
 * the phone can't read or write what it keeps, with the code `NO_SPACE` if
 * that is why. What is kept is then as it was.
 */
export interface NativeDownloads {
  /** The downloads as they are now, asking iOS how far each has got. */
  read(): Promise<NativeDownloadsState>
  /**
   * Downloads the episode from this address, on from what iOS kept of an
   * earlier try if it can. Does nothing if it is downloading or downloaded.
   * Call it only while the app is open: iOS puts off what is started in the
   * background. The artwork, if there is any, is kept too, for the lock screen.
   */
  start(options: { episode: Episode; address: string; artworkUrl: string | null }): Promise<NativeDownloadsState>
  /** Cancels the download if it is running, deletes what is stored of it, and forgets it. */
  remove(options: { episodeId: string }): Promise<NativeDownloadsState>
  /**
   * Calls the listener when a download changes, and a few times a second as
   * one arrives, but never while the app is in the background: JavaScript is
   * stopped there. So ask for the state on its return. Returns a function
   * that stops it.
   */
  onState(listener: (state: NativeDownloadsState) => void): () => void
}

export interface NativeDownloadsState {
  /** Never lower than in an earlier state, so one that arrives late is known to be out of date. */
  version: number
  /** Oldest download first. */
  downloads: NativeDownload[]
}

export interface NativeDownload {
  /** As it was given to `start`. */
  episode: Episode
  /**
   * `downloading` includes waiting for the network, which iOS does by itself.
   * iOS has given up on one that is `interrupted`.
   */
  status: 'downloading' | 'interrupted' | 'downloaded' | 'failed'
  /** How much has arrived. For one that is interrupted, how much of that iOS kept to go on from. */
  bytes: number
  /** Missing unless the host says how many bytes there are. */
  total?: number
  /** Where one that is downloaded is stored, for the player. It can change whenever the app is launched, so don't keep it. */
  url?: string
  /** Why one that is failed did. */
  reason?: DownloadFailure
}
