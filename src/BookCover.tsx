import { useRef } from 'react'
import { type Book, shortTitle } from './books'
import { type BookCovers, useBookCover } from './useBookCover'

export function BookCover({ book, title = shortTitle(book), covers, size, lazy }: {
  book: Book
  title?: string
  covers?: BookCovers
  lazy?: boolean
  size?: 'mini' | 'hero'
}) {
  const placeholder = useRef<HTMLSpanElement>(null)
  const [image, onFailed] = useBookCover(book, covers, lazy ? placeholder : undefined)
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
      onError={onFailed}
    />
  ) : (
    <span ref={placeholder} className={`cover-fallback ${artwork}`} aria-hidden="true">
      {title}
    </span>
  )
}
