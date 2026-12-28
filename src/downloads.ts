import { useCallback, useEffect, useState, useSyncExternalStore } from 'react'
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

/** How much of the file is stored, to the whole percent, of a known size. */
export function percentOf(bytes: number, total: number) {
  return Math.floor((Math.min(bytes, total) / total) * 100)
}

/**
 * Opens downloads for the signed-in session. Open on the first render so
 * stored copies can be found before effects load an episode to play.
 */
export function useDownloads(service: DownloadsService): Downloads {
  const [downloads] = useState(() => service.open())
  useEffect(() => downloads.watchDevice(), [downloads])
  return downloads
}

/** Only screens that display downloads need to redraw as bytes arrive. */
export function useDownloadUpdates(downloads: Downloads) {
  useSyncExternalStore(downloads.subscribe, downloads.getVersion)
}


/** A progress report for one episode should only wake its own rows. */
export function useEpisodeDownload(downloads: Downloads, id: string) {
  const subscribe = useCallback((listener: () => void) => downloads.subscribe(listener, id), [downloads, id])
  return useSyncExternalStore(subscribe, () => downloads.get(id))
}
