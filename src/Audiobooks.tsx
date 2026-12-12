import { useEffect, useState } from 'react'
import { Dialog, DialogActions } from './Dialog'
import { formatDuration } from './format'
import type { Book, NativeBooks } from './native/books'
import type { Books } from './useBooks'

const problems = {
  unreachable: 'Audiobookshelf is unreachable. Cached books can’t play offline.',
  expired: 'Your Audiobookshelf session expired. Sign in again.',
  denied: 'Sign-in failed. Check your username and password.',
  noLibraries: 'This account has no accessible book libraries.',
  invalid: 'Enter an HTTPS server address without a path, query or credentials.',
  storage: 'Couldn’t access this device’s book library. Try again.',
}

export function BookConnection({ shelf }: { shelf: Books }) {
  const { catalog, busy } = shelf
  const problem = catalog?.problem ?? (catalog?.library && !shelf.online ? 'unreachable' : undefined)
  const connected = !!catalog?.library
  const reconnect = problem === 'expired' || problem === 'denied' || problem === 'noLibraries' || problem === 'invalid'
  return (
    <section className="tray book-connection" aria-labelledby="book-connection">
      <h2 id="book-connection">Audiobookshelf</h2>
      {connected && <p>{catalog.library}</p>}
      {problem && <p role="alert">{problems[problem]}</p>}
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

function Cover({ book, service }: { book: Book; service: NativeBooks }) {
  const [image, setImage] = useState<string>()
  useEffect(() => {
    let current = true
    void service.cover({ id: book.id }).then(
      (result) => {
        if (current) setImage(result.image)
      },
      () => {},
    )
    return () => {
      current = false
    }
  }, [book, service])
  return image ? (
    <img alt={book.title + ' cover'} src={image} onError={() => setImage(undefined)} />
  ) : (
    <span className="cover-fallback" aria-hidden="true">
      {book.title}
    </span>
  )
}

export function Audiobooks({ shelf }: { shelf: Books }) {
  const [selected, select] = useState<string>()
  const recording = shelf.catalog?.books.find((book) => book.id === selected)
  const close = () => select(undefined)
  return (
    <>
      <BookConnection shelf={shelf} />
      <ul className="tray book-grid" aria-label="Audiobooks">
        {shelf.catalog?.books.map((book) => (
          <li key={book.id}>
            <button className="plain" type="button" onClick={() => select(book.id)}>
              <Cover book={book} service={shelf.service} />
              <strong>{book.title}</strong>
              <span>{book.author}</span>
              <span>{book.duration > 0 ? formatDuration(book.duration) : 'Unknown duration'}</span>
            </button>
          </li>
        ))}
      </ul>
      {recording && (
        <Dialog id="recording" title={recording.title} onClose={close}>
          <p>{recording.author}</p>
          {recording.edition && <p>{recording.edition}</p>}
          <p>Recording {recording.id.slice(0, 8)}</p>
          <p>
            {!recording.supported && 'Unsupported recording · '}
            {recording.format}
            {recording.duration > 0 && ' · ' + formatDuration(recording.duration)}
          </p>
          <DialogActions onClose={close} cancel="Close" />
        </Dialog>
      )}
    </>
  )
}
