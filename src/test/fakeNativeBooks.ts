import type { Book, NativeBooks, Shelf } from '../native/books'

type Recording = Book & { cover?: string }

/** The native picker chooses the listener's Fiction library. Swift tests exercise actual HTTP pagination. */
export class FakeNativeBooks {
  delay?: Promise<void>
  pages: Recording[][] = []
  problem?: Shelf['problem']
  private cache: Omit<Shelf, 'books'> & { books: Recording[] } = { books: [] }

  forPage(page: { open: boolean }): NativeBooks {
    const gone = () => new Promise<never>(() => {})
    return {
      current: async () => (page.open ? this.cache : gone()),
      connect: async () => {
        if (!page.open) return gone()
        this.cache = { library: 'Fiction', books: this.pages.flat() }
        return this.cache
      },
      disconnect: async () => {
        if (!page.open) return gone()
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
