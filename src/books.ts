import type { DownloadState } from './services'

/** The entire public projection. Native code keeps credentials, paths and server identifiers. */
export interface Book {
  id: string
  title: string
  author: string
  duration: number
  edition: string
  format: string
  supported: boolean
  downloadable?: boolean
}

/** The title without a trailing "(Unabridged)", for the app's screens. Book details and native code keep it whole. */
export function shortTitle({ title }: Pick<Book, 'title'>): string {
  return title.replace(/\s*(?:\(unabridged\)|\[unabridged\])\s*$/i, '') || title
}

export type BookPlaybackProblem = 'expired' | 'unsupported' | 'unavailable'

export interface Shelf {
  library?: string
  problem?: 'unreachable' | 'expired' | 'denied' | 'noLibraries' | 'invalid' | 'storage'
  books: Book[]
}

export type BookDownload = { book: Book; current: boolean } & Exclude<DownloadState, { status: 'none' }>

/** Whether a complete copy of the recording, as the catalog has it now, is on this device. */
export const isStored = (file: BookDownload | undefined) => file?.status === 'downloaded' && file.current

export const canDownload = (book: Book) => book.supported && book.downloadable !== false

export interface BookService {
  downloads(): Promise<BookDownload[]>
  onDownloadsChanged(listener: () => void): () => void
  download(options: { id: string }): Promise<void>
  removeDownload(options: { id: string }): Promise<void>
  onExpiry(listener: () => void): () => void
  current(): Promise<Shelf>
  connect(): Promise<Shelf>
  refresh(): Promise<Shelf>
  disconnect(): Promise<Shelf>
  cover(options: { id: string }): Promise<{ image?: string }>
}

/** The listener's place in a recording, in absolute seconds, at the device's change time. */
export interface BookState {
  bookId: string
  position: number
  finished: boolean
  at: number
}
