import type { NativeBridge } from '../native/bridge'
import type { Book, BookDownload, Shelf } from '../books'

type Recording = Book & { cover?: string }

/** The native picker chooses the listener's Fiction library. Swift tests exercise actual HTTP pagination. */
export class FakeNativeBooks {
  delay?: Promise<void>
  private expired?: () => void
  hidden = false

  expire() {
    this.cache = { ...this.cache, problem: 'expired' }
    if (!this.hidden) this.expired?.()
  }

  private changes?: () => void
  private copies = new Map<string, Map<string, BookDownload>>()
  report(copy: BookDownload) {
    if (!this.owner) return
    const copies = this.copies.get(this.owner) ?? new Map<string, BookDownload>()
    this.copies.set(this.owner, copies.set(copy.book.id, copy))
    if (!this.hidden) this.changes?.()
  }

  /** How the download of this recording stands, or "none". */
  statusOf(id: string) {
    return this.copies.get(this.owner ?? '')?.get(id)?.status ?? 'none'
  }

  pages: Recording[][] = []
  problem?: Shelf['problem']
  private owner?: string
  private shelves = new Map<string, Omit<Shelf, 'books'> & { books: Recording[] }>()
  private get cache() {
    return (this.owner && this.shelves.get(this.owner)) || { books: [] }
  }
  private set cache(value: Omit<Shelf, 'books'> & { books: Recording[] }) {
    if (this.owner) this.shelves.set(this.owner, value)
  }

  forPage(page: { open: boolean }, stopBook: () => void): NativeBridge['books'] {
    const gone = () => new Promise<never>(() => {})
    return {
      bindAccount: async ({ owner, clearing }) => {
        if (!page.open) return gone()
        this.owner = owner
        if (clearing) {
          this.shelves.delete(clearing)
          this.copies.delete(clearing)
        }
      },
      onDownloadsChanged: (listener) => {
        this.changes = () => { if (page.open) listener() }
        return () => { this.changes = undefined }
      },
      downloads: async () => [...(this.copies.get(this.owner ?? '')?.values() ?? [])],
      download: async ({ id }) => {
        const book = this.cache.books.find((book) => book.id === id)
        if (!book?.supported) throw new Error()
        this.report({ book, current: true, status: 'downloading', bytes: 0, total: 1_000_000 })
      },
      removeDownload: async ({ id }) => {
        this.copies.get(this.owner ?? '')?.delete(id)
        this.changes?.()
      },
      onExpiry: (listener) => {
        this.expired = () => { if (page.open) listener() }
        return () => { this.expired = undefined }
      },
      current: async () => (page.open ? this.cache : gone()),
      connect: async () => {
        if (!page.open) return gone()
        this.cache = { library: 'Fiction', books: this.pages.flat() }
        return this.cache
      },
      disconnect: async () => {
        if (!page.open) return gone()
        stopBook()
        if (this.owner) this.copies.delete(this.owner)
        this.cache = { books: [] }
        return this.cache
      },
      refresh: async () => {
        if (!page.open) return gone()
        this.cache = this.problem ? { ...this.cache, problem: this.problem } : { library: 'Fiction', books: this.pages.flat() }
        const reply = this.cache
        await this.delay
        return reply
      },
      cover: async ({ id }) => (page.open ? { image: this.cache.books.find((book) => book.id === id)?.cover } : gone()),
    }
  }
}
