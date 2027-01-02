import { useState } from 'react'
import { BookConnectionNotice, BookDownloadProblem } from './BookConnection'
import { BookCover } from './BookCover'
import { BookDownloadControl } from './BookDownloadControl'
import { BookList } from './BookList'
import type { BookActions } from './BookRow'
import { Dialog, DialogActions } from './Dialog'
import { EmptyState } from './EmptyState'
import { FilterChips } from './FilterChips'
import { formatDuration } from './format'
import { type Book, isStored } from './books'
import { DirectionalView } from './MotionViews'
import { useBookAvailability, useBookDownloadProblem } from './useBookDownloads'
import type { Books } from './useBooks'

export function BooksInProgress({ shelf, actions }: { shelf: Books; actions: BookActions }) {
  return (
    <>
      <h2 className="books-heading">Audiobooks</h2>
      <BookList label="Audiobooks in progress" books={shelf.unfinished} shelf={shelf} actions={actions} />
      <h2 className="books-heading">Episodes</h2>
    </>
  )
}

const BOOK_FILTERS = [
  { chip: 'all', label: 'All' },
  { chip: 'notStarted', label: 'Not started' },
  { chip: 'downloaded', label: 'Downloaded' },
  { chip: 'finished', label: 'Finished' },
] as const
export type BookFilter = (typeof BOOK_FILTERS)[number]['chip']
const BOOK_FILTER_ORDER = BOOK_FILTERS.map(({ chip }) => chip)

const emptyMessages: Record<Exclude<BookFilter, 'all'>, string> = {
  notStarted: 'No books left to start.',
  downloaded: 'No downloaded books.',
  finished: 'No finished books.',
}

/** Every book, those the listener is in the middle of first, or those of them that a filter lets through. */
export function Audiobooks({ shelf, actions, filter, onSelectFilter }: {
  shelf: Books
  actions: BookActions
  /** Kept by the app, so it outlasts a visit to another screen. */
  filter: BookFilter
  onSelectFilter: (filter: BookFilter) => void
}) {
  const [selected, select] = useState<string>()
  const recording = shelf.catalog?.books.find((book) => book.id === selected)
  const close = () => select(undefined)
  const rowActions = { ...actions, onOpen: (book: Book) => (book.supported ? actions.onOpen(book) : select(book.id)) }
  return (
    <>
      <BookConnectionNotice shelf={shelf} />
      <BookDownloadProblem shelf={shelf} />
      {shelf.ordered.length > 0 && (
        <FilterChips label="Filter audiobooks" chips={BOOK_FILTERS} value={filter} onSelect={onSelectFilter} />
      )}
      <DirectionalView value={filter} order={BOOK_FILTER_ORDER} className="books-view">
        <FilteredBooks shelf={shelf} actions={rowActions} filter={filter} />
      </DirectionalView>
      {recording && <BookDetails shelf={shelf} recording={recording} close={close} />}
    </>
  )
}

/** Unsupported recordings show only with no filter on. */
function FilteredBooks({ shelf, actions, filter }: { shelf: Books; actions: BookActions; filter: BookFilter }) {
  const files = useBookAvailability(shelf)
  const shown = shelf.ordered.filter((book) => {
    if (filter === 'all') return true
    if (!book.supported) return false
    const place = shelf.places.get(book.id)
    if (filter === 'notStarted') return !place
    if (filter === 'finished') return place?.finished
    return isStored(files.get(book.id))
  })
  // With no books at all, the connection's notice says so.
  if (filter !== 'all' && shown.length === 0 && shelf.ordered.length > 0) return <EmptyState>{emptyMessages[filter]}</EmptyState>
  return <BookList label="Audiobooks" books={shown} shelf={shelf} actions={actions} />
}

export function BookDetails({ recording, shelf, close }: { recording: Book; shelf: Books; close: () => void }) {
  const downloadProblem = useBookDownloadProblem(shelf)
  return (
    <Dialog id="recording" title={recording.title} onClose={close}>
      <div className="cover-heading">
        <BookCover book={recording} title={recording.title} covers={shelf.covers} size="mini" />
        <div>
          <strong>{recording.author}</strong>
          {recording.edition && <p>{recording.edition}</p>}
        </div>
      </div>
      <p>Recording {recording.id.slice(0, 8)}</p>
      <p>
        {!recording.supported && 'Unsupported recording · '}
        {recording.format}
        {recording.duration > 0 && ' · ' + formatDuration(recording.duration)}
      </p>
      <BookDownloadControl shelf={shelf} book={recording} title={recording.title} />
      {downloadProblem && <p role="alert">{downloadProblem}</p>}
      <DialogActions onClose={close} cancel="Close" />
    </Dialog>
  )
}
