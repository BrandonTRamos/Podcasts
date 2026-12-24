import { useEffect, useState } from 'react'
import { type Book, type BookService, shortTitle } from './books'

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

export function BookCover({ book, title = shortTitle(book), service, size }: {
  book: Book
  title?: string
  service?: BookService
  size?: 'mini' | 'hero'
}) {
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
  const image = cover?.book === book ? cover.image : undefined
  const artwork = size ? `artwork artwork-${size}` : ''
  return image ? (
    <img
      className={`book-cover ${artwork}`}
      alt={title + ' cover'}
      src={image}
      // Now Playing draws the whole cover, so its box needs the picture's shape. CSS can't enlarge a small one to fit.
      onLoad={({ currentTarget: { naturalWidth, naturalHeight, style } }) => {
        if (naturalHeight) style.setProperty('--shape', String(naturalWidth / naturalHeight))
      }}
      onError={() => setCover({ book, image: undefined })}
    />
  ) : (
    <span className={`cover-fallback ${artwork}`} aria-hidden="true">
      {title}
    </span>
  )
}
