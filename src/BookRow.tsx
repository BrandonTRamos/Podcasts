import { BookCover } from './BookCover'
import { BookDownloadControl } from './BookDownloadControl'
import { type Book, type BookState, shortTitle } from './books'
import { formatDuration } from './format'
import { CheckIcon, PauseIcon, PlayIcon } from './Icons'
import { useBookDownloadState } from './useBookDownloads'
import type { Books } from './useBooks'

/** What a row of any list of books does. */
export interface BookActions {
  /** The book playing now, not one loaded but paused. */
  playingId: string | null
  /** Opens it paused, at its place. */
  onOpen: (book: Book) => void
  /** Plays it from its place, staying on the list. */
  onPlay: (book: Book) => void
  onPause: () => void
}

/** What is left of a book started, or how long another is. Null if its length isn't known. */
function amountOf(book: Book, place: BookState | undefined): string | null {
  if (!(book.duration > 0)) return null
  if (!place || place.finished) return formatDuration(book.duration)
  return `${formatDuration(Math.max(0, book.duration - place.position))} left`
}

/** The share of the recording heard, from 0 to 1. */
function shareHeard(book: Book, place: BookState | undefined): number {
  if (place?.finished) return 1
  if (!place || !(book.duration > 0)) return 0
  return Math.min(1, Math.max(0, place.position / book.duration))
}

/**
 * One book in a list. Its ring plays or pauses it there, and the rest of the
 * row opens it. A finished book's ring is only a mark, part of what opens it.
 */
export function BookRow({ book, shelf, actions }: { book: Book; shelf: Books; actions: BookActions }) {
  const file = useBookDownloadState(shelf).files.get(book.id)
  const place = shelf.places.get(book.id)
  const title = shortTitle(book)
  const downloaded = file?.status === 'downloaded' && file.current
  const unavailable = !shelf.online && !downloaded
  const playing = actions.playingId === book.id
  const amount = amountOf(book, place)
  const finished = book.supported && place?.finished === true

  let status = amount ?? 'Unknown duration'
  if (!book.supported) status = 'Unsupported recording'
  else if (unavailable) status = 'Not available offline'
  else if (finished) status = 'Finished'

  const action = `${playing ? 'Pause' : 'Play'} ${title}`
  return (
    <li className="book-row">
      <button className="plain book-open" type="button" onClick={() => actions.onOpen(book)}>
        <BookCover book={book} service={shelf.service} size="mini" />
        <span className="book-text">
          <strong>{title}</strong>
          <span>{book.author}</span>
          <span className="book-status">
            {downloaded && (
              <>
                <CheckIcon size={13} />
                <span className="visually-hidden">Downloaded</span>{' '}
              </>
            )}
            <span>{status}</span>
          </span>
        </span>
        {finished && (
          <span className="book-ring">
            <Ring share={1} />
            <CheckIcon size={18} />
          </span>
        )}
      </button>
      {book.supported && !finished && (
        <button
          className="plain book-ring"
          type="button"
          aria-label={amount === null ? action : `${action}, ${amount}`}
          disabled={unavailable && !playing}
          onClick={() => (playing ? actions.onPause() : actions.onPlay(book))}
        >
          <Ring share={shareHeard(book, place)} />
          {playing ? <PauseIcon size={18} /> : <PlayIcon size={18} />}
        </button>
      )}
      {!downloaded && <BookDownloadControl shelf={shelf} book={book} />}
    </li>
  )
}

function Ring({ share }: { share: number }) {
  return (
    <svg className="book-ring-arc" viewBox="0 0 40 40" aria-hidden="true">
      <circle cx="20" cy="20" r="17" />
      {share > 0 && <circle cx="20" cy="20" r="17" pathLength={100} strokeDasharray={`${share * 100} 100`} />}
    </svg>
  )
}
