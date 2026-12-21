import { useEffect, useState } from 'react'
import { DownloadControl } from './DownloadControl'
import { Dialog, DialogActions } from './Dialog'
import { formatDuration } from './format'
import type { Book, BookService } from './books'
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

export function BookCover({ book, service, size }: { book: Book; service?: BookService; size?: 'mini' | 'hero' }) {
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
    <img className={artwork} alt={book.title + ' cover'} src={image} onError={() => setCover({ book, image: undefined })} />
  ) : (
    <span className={`cover-fallback ${artwork}`} aria-hidden="true">
      {book.title}
    </span>
  )
}

type OpenBook = (book: Book, play?: boolean) => void

export function BookDownloadControl({ shelf, book, manage = false }: { shelf: Books; book: Book; manage?: boolean }) {
  const { files } = useBookDownloadState(shelf)
  const file = files.get(book.id)
  if (!file && (!book.supported || book.downloadable === false)) return null
  const canRemove = file && (manage || file.status === 'downloading' || file.status === 'interrupted' || !file.current)
  return (
    <div className="book-download" role="group" aria-label={`Download options for ${book.title}`}>
      {file && !file.current && <p>This recording has changed or left the library.</p>}
      <DownloadControl
        book
        download={file ?? { status: 'none' }}
        onDownload={file?.current === false ? undefined : () => shelf.download(book)}
        onRemove={canRemove ? () => shelf.removeDownload(book) : undefined}
      />
    </div>
  )
}

function BookCard({ book, shelf, open, compact }: {
  book: Book
  shelf: Books
  open: OpenBook
  compact?: boolean
}) {
  const place = shelf.places.get(book.id)
  const duration = book.duration
  let progress = duration > 0 ? formatDuration(duration) : 'Unknown duration'
  if (place?.finished) progress = 'Finished'
  else if (place && duration > 0) {
    const percent = Math.min(100, Math.floor((100 * place.position) / duration))
    const remaining = formatDuration(Math.max(0, duration - place.position))
    progress = `${percent}% · ${remaining} left`
  }
  return (
    <>
      <button className="plain book-card" type="button" onClick={() => open(book)}>
        <BookCover book={book} service={shelf.service} size={compact ? 'mini' : undefined} />
        <strong>{book.title}</strong>
        <span>{book.author}</span>
        <span>{progress}</span>
      </button>
      <BookDownloadControl shelf={shelf} book={book} />
    </>
  )
}

export function BooksInProgress({ shelf, onOpen }: { shelf: Books; onOpen: OpenBook }) {
  return (
    <>
      <h2>Audiobooks</h2>
      <ul className="tray book-grid" aria-label="Audiobooks in progress">
        {shelf.unfinished.map((book) => (
          <li key={book.id}><BookCard book={book} shelf={shelf} open={onOpen} /></li>
        ))}
      </ul>
      <h2>Episodes</h2>
    </>
  )
}

export function Audiobooks({ shelf, onOpen }: { shelf: Books; onOpen: OpenBook }) {
  const [selected, select] = useState<string>()
  const recording = shelf.catalog?.books.find((book) => book.id === selected)
  const close = () => select(undefined)
  const [recent] = shelf.unfinished
  const open = (book: Book) => (book.supported ? onOpen(book) : select(book.id))
  return (
    <>
      <BookConnection shelf={shelf} />
      {recent && (
        <section className="tray continue-book" aria-labelledby="continue-listening">
          <h2 id="continue-listening">Continue listening</h2>
          <BookCard book={recent} shelf={shelf} open={open} compact />
          <button className="primary" type="button" onClick={() => onOpen(recent, true)}>Resume</button>
        </section>
      )}
      <ul className="tray book-grid" aria-label="Audiobooks">
        {shelf.catalog?.books.filter((book) => book !== recent).map((book) => (
          <li key={book.id}>
            <BookCard book={book} shelf={shelf} open={open} />
            {book.supported && shelf.places.get(book.id)?.finished && (
              <button type="button" onClick={() => onOpen(book, true)}>Replay</button>
            )}
          </li>
        ))}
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
