import { useEffect, useState } from 'react'
import type { Book, BookService } from './books'

const coverLoads = new WeakMap<BookService, WeakMap<Book, Promise<string | undefined>>>()

function loadCover(service: BookService, book: Book): Promise<string | undefined> {
  let loads = coverLoads.get(service)
  if (!loads) {
    loads = new WeakMap()
    coverLoads.set(service, loads)
  }
  const existing = loads.get(book)
  if (existing) return existing
  const pending = service.cover({ id: book.id }).then(
    (result) => {
      if (loads?.get(book) === pending) loads.delete(book)
      return result.image
    },
    () => {
      if (loads?.get(book) === pending) loads.delete(book)
      return undefined
    },
  )
  loads.set(book, pending)
  return pending
}

/** A book's cover, and what to call if it fails to show. */
export function useBookCover(book: Book, service?: BookService): [image: string | undefined, onFailed: () => void] {
  const [cover, setCover] = useState<{ book: Book; image?: string }>()
  useEffect(() => {
    if (!service) return
    let current = true
    void loadCover(service, book).then((loaded) => {
      if (current) setCover({ book, image: loaded })
    })
    return () => {
      current = false
    }
  }, [book, service])
  return [cover?.book === book ? cover.image : undefined, () => setCover({ book, image: undefined })]
}
