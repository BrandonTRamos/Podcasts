import { useState } from 'react'
import { BookConnectionNotice, BookDownloadProblem } from './BookConnection'
import { BookCover } from './BookCover'
import { BookDownloadControl } from './BookDownloadControl'
import { type BookActions, BookRow } from './BookRow'
import { Dialog, DialogActions } from './Dialog'
import { formatDuration } from './format'
import type { Book } from './books'
import { DirectionalView } from './Motion'
import { useBookDownloadState } from './useBookDownloads'
import type { Books } from './useBooks'

export function BooksInProgress({ shelf, actions }: { shelf: Books; actions: BookActions }) {
  return (
    <>
      <h2 className="books-heading">Audiobooks</h2>
      <ul className="tray book-list" aria-label="Audiobooks in progress">
        {shelf.unfinished.map((book) => <BookRow key={book.id} book={book} shelf={shelf} actions={actions} />)}
      </ul>
      <h2 className="books-heading">Episodes</h2>
    </>
  )
}

const BOOK_FILTERS = [
  { filter: 'all', label: 'All' },
  { filter: 'notStarted', label: 'Not started' },
  { filter: 'downloaded', label: 'Downloaded' },
  { filter: 'finished', label: 'Finished' },
] as const
export type BookFilter = (typeof BOOK_FILTERS)[number]['filter']
const BOOK_FILTER_ORDER = BOOK_FILTERS.map(({ filter }) => filter)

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
        <div className="book-filters" role="group" aria-label="Filter audiobooks">
          {BOOK_FILTERS.map((one) => (
            <button key={one.filter} type="button" aria-pressed={filter === one.filter} onClick={() => onSelectFilter(one.filter)}>
              {one.label}
            </button>
          ))}
        </div>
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
  const { files } = useBookDownloadState(shelf)
  const shown = shelf.ordered.filter((book) => {
    if (filter === 'all') return true
    if (!book.supported) return false
    const place = shelf.places.get(book.id)
    if (filter === 'notStarted') return !place
    if (filter === 'finished') return place?.finished
    const file = files.get(book.id)
    return file?.status === 'downloaded' && file.current
  })
  // With no books at all, the connection's notice says so.
  if (filter !== 'all' && shown.length === 0 && shelf.ordered.length > 0) return <p>{emptyMessages[filter]}</p>
  return (
    <ul className="tray book-list" aria-label="Audiobooks">
      {shown.map((book) => <BookRow key={book.id} book={book} shelf={shelf} actions={actions} />)}
    </ul>
  )
}

export function BookDetails({ recording, shelf, close }: { recording: Book; shelf: Books; close: () => void }) {
  const { downloadProblem } = useBookDownloadState(shelf)
  return (
    <Dialog id="recording" title={recording.title} onClose={close}>
      <div className="cover-heading">
        <BookCover book={recording} service={shelf.service} size="mini" />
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
      <BookDownloadControl shelf={shelf} book={recording} />
      {downloadProblem && <p role="alert">{downloadProblem}</p>}
      <DialogActions onClose={close} cancel="Close" />
    </Dialog>
  )
}
