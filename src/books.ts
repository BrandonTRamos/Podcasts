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

export type BookPlaybackProblem = 'expired' | 'unsupported' | 'unavailable'

export interface Shelf {
  library?: string
  problem?: 'unreachable' | 'expired' | 'denied' | 'noLibraries' | 'invalid' | 'storage'
  books: Book[]
}

export type BookDownload = { book: Book; current: boolean } & Exclude<DownloadState, { status: 'none' }>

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
