import { type Book, type BookService, shortTitle } from './books'
import { useBookCover } from './useBookCover'

export function BookCover({ book, title = shortTitle(book), service, size }: {
  book: Book
  title?: string
  service?: BookService
  size?: 'mini' | 'hero'
}) {
  const [image, onFailed] = useBookCover(book, service)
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
    <span className={`cover-fallback ${artwork}`} aria-hidden="true">
      {title}
    </span>
  )
}
