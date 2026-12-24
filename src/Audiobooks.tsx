import { useState } from 'react'
import { BookConnectionNotice, BookDownloadProblem } from './BookConnection'
import { BookCover } from './BookCover'
import { BookDownloadControl } from './BookDownloadControl'
import { type BookActions, BookRow } from './BookRow'
import { Dialog, DialogActions } from './Dialog'
import { formatDuration } from './format'
import type { Book } from './books'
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

/** Every book, those the listener is in the middle of first. */
export function Audiobooks({ shelf, actions }: { shelf: Books; actions: BookActions }) {
  const [selected, select] = useState<string>()
  const recording = shelf.catalog?.books.find((book) => book.id === selected)
  const close = () => select(undefined)
  const rowActions = { ...actions, onOpen: (book: Book) => (book.supported ? actions.onOpen(book) : select(book.id)) }
  return (
    <>
      <BookConnectionNotice shelf={shelf} />
      <BookDownloadProblem shelf={shelf} />
      <ul className="tray book-list" aria-label="Audiobooks">
        {shelf.ordered.map((book) => <BookRow key={book.id} book={book} shelf={shelf} actions={rowActions} />)}
      </ul>
      {recording && <BookDetails shelf={shelf} recording={recording} close={close} />}
    </>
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
