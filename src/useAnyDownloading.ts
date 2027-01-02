import { useSyncExternalStore } from 'react'
import type { Downloads } from './services'
import type { Books } from './useBooks'

export type DownloadSources = {
  downloads: Pick<Downloads, 'list' | 'subscribeFiles'>
  shelf: Pick<Books, 'subscribeDownloadStatus' | 'getDownloadsSnapshot'>
}

/** Whether any episode or book is downloading. Follows changes of status only, so arriving bytes redraw nothing. */
export function useAnyDownloading({ downloads, shelf }: DownloadSources): boolean {
  const episode = useSyncExternalStore(downloads.subscribeFiles, () =>
    downloads.list().some(({ state }) => state.status === 'downloading'),
  )
  const book = useSyncExternalStore(shelf.subscribeDownloadStatus, () => {
    for (const file of shelf.getDownloadsSnapshot().availability.values()) if (file.status === 'downloading') return true
    return false
  })
  return episode || book
}
