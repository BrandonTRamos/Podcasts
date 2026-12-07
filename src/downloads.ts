import { useEffect, useState, useSyncExternalStore } from 'react'
import type { Downloads, DownloadsService, DownloadState, StoredDownload } from './services'

/** Whether the device holds something of the download, or has lost it: what the downloads screen lists. */
export function isStored(state: DownloadState): state is StoredDownload['state'] {
  return (
    state.status === 'downloading' ||
    state.status === 'interrupted' ||
    state.status === 'downloaded' ||
    state.status === 'lost'
  )
}

/** How much room a download takes on the device. */
export function storedBytes(state: DownloadState): number {
  return isStored(state) && state.status !== 'lost' ? state.bytes : 0
}

/** How much of the file is stored, to the whole percent, of a known size. */
export function percentOf(bytes: number, total: number) {
  return Math.floor((Math.min(bytes, total) / total) * 100)
}

/**
 * Opens the downloads for the life of the calling component, re-rendering it
 * as they change. Opened while first rendering, not in an effect, so that
 * stored copies can be found before effects load an episode to play.
 */
export function useDownloads(service: DownloadsService): Downloads {
  const [downloads] = useState(() => service.open())
  useSyncExternalStore(downloads.subscribe, downloads.getVersion)
  useEffect(() => downloads.watchDevice(), [downloads])
  return downloads
}
