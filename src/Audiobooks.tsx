import { useState } from 'react'
import { BookCover } from './BookCover'
import { BookDownloadControl } from './BookDownloadControl'
import { type BookActions, BookRow } from './BookRow'
import { Dialog, DialogActions } from './Dialog'
import { formatDuration } from './format'
import type { Book } from './books'
import { useBookDownloadState } from './useBookDownloads'
import type { Books } from './useBooks'

const problems = {
  unreachable: 'Audiobookshelf is unreachable. Only downloaded audiobooks can play offline.',
  expired: 'Your Audiobookshelf session expired. Sign in again.',
  denied: 'Sign-in failed. Check your username and password.',
  noLibraries: 'This account has no accessible book libraries.',
  invalid: 'Enter an HTTPS server address without a path, query or credentials.',
  storage: 'Couldn’t access this device’s book library. Try again.',
}

export function BookConnection({ shelf }: { shelf: Books }) {
  const { catalog, busy } = shelf
  const { downloadProblem } = useBookDownloadState(shelf)
  const problem = catalog?.problem ?? (catalog?.library && !shelf.online ? 'unreachable' : undefined)
  const connected = !!catalog?.library
  const reconnect = problem === 'expired' || problem === 'denied' || problem === 'noLibraries' || problem === 'invalid'
  return (
    <section className="tray book-connection" aria-labelledby="book-connection">
      <h2 id="book-connection">Audiobookshelf</h2>
      {connected && <p>{catalog.library}</p>}
      {problem && <p role="alert">{problems[problem]}</p>}
      {downloadProblem && <p role="alert">{downloadProblem}</p>}
      {busy && <p role="status">Loading audiobooks…</p>}
      {!busy && !problem && connected && !catalog.books.length && (
        <p>No audiobooks yet. Add a book in Audiobookshelf, then refresh.</p>
      )}
      {catalog &&
        (!connected || reconnect ? (
          <button type="button" className="primary" disabled={busy} onClick={() => void shelf.connect()}>
            {connected ? 'Reconnect Audiobookshelf' : 'Connect Audiobookshelf'}
          </button>
        ) : (
          <button type="button" disabled={busy} onClick={() => void shelf.refresh()}>
            {problem ? 'Retry' : 'Refresh books'}
          </button>
        ))}
      {connected && (
        <button type="button" onClick={() => void shelf.disconnect()}>
          Disconnect Audiobookshelf
        </button>
      )}
    </section>
  )
}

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
      <BookConnection shelf={shelf} />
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
