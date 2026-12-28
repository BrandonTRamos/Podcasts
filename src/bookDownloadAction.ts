import { type Book, type BookAvailability, canDownload } from './books'

/** The one thing to do about a book's download from its row. */
export interface BookDownloadAction {
  /** What its button says. */
  label: string
  /** The same, for a book of this title. */
  name: (title: string) => string
  /** Whether it takes the download, or what there is of it, off this device. Otherwise it starts one. */
  removes?: boolean
  /** Whether it takes away something whole, and so is red. */
  deletes?: boolean
}

const actions = {
  none: { label: 'Download', name: (title) => `Download ${title}` },
  downloading: { label: 'Cancel', name: (title) => `Cancel download of ${title}`, removes: true },
  interrupted: { label: 'Resume', name: (title) => `Resume download of ${title}` },
  failed: { label: 'Try again', name: (title) => `Try again to download ${title}` },
  lost: { label: 'Download again', name: (title) => `Download again: ${title}` },
  useless: { label: 'Delete', name: (title) => `Delete download of ${title}`, removes: true, deletes: true },
} satisfies Record<string, BookDownloadAction>

/**
 * What can be done about a book's download, or null for nothing: a complete,
 * current copy, or none of a book that can't be downloaded. What was stored of
 * a recording that has since changed, or can no longer be downloaded, can't be
 * carried on with, only deleted.
 */
export function bookDownloadAction(book: Book, file: BookAvailability | undefined): BookDownloadAction | null {
  if (!file) return canDownload(book) ? actions.none : null
  if (file.status === 'downloading') return actions.downloading
  if (!file.current) return actions.useless
  if (file.status === 'downloaded') return null
  return canDownload(book) ? actions[file.status] : actions.useless
}
