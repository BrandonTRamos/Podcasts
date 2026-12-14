import type { NativeBridge } from '../native/bridge'
import type { Book, Shelf } from '../books'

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
        if (clearing) this.shelves.delete(clearing)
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
