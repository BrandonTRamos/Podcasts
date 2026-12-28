import { type CSSProperties, useMemo, useRef } from 'react'
import { bookDownloadAction } from './bookDownloadAction'
import { type BookActions, BookRow } from './BookRow'
import type { Book } from './books'
import { useBookAvailability } from './useBookDownloads'
import { useSwipeRow } from './swipeRow'
import type { Books } from './useBooks'

/** How much of a row its download action takes, uncovered. */
const ACTION_PX = 104

/** Books in rows, a hairline apart. Swiping one left uncovers what can be done about its download. */
export function BookList({ label, books, shelf, actions }: { label: string; books: Book[]; shelf: Books; actions: BookActions }) {
  const list = useRef<HTMLUListElement>(null)
  // The books and what a swipe of each uncovers, and so not every step of a download.
  const files = useBookAvailability(shelf)
  const uncovers = useMemo(() => {
    return books.map((book) => `${book.id} ${bookDownloadAction(book, files.get(book.id))?.label}`).join('\n')
  }, [books, files])
  const { swiped, close } = useSwipeRow(list, ACTION_PX, uncovers)
  return (
    <ul ref={list} className="tray book-list" aria-label={label} style={{ '--uncovered': `${ACTION_PX}px` } as CSSProperties}>
      {books.map((book) => (
        <BookRow
          key={book.id}
          book={book}
          shelf={shelf}
          actions={actions}
          swiped={swiped?.id === book.id ? swiped.phase : undefined}
          onSwipeDone={close}
        />
      ))}
    </ul>
  )
}
