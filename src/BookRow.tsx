import { BookCover } from './BookCover'
import { type BookDownloadAction, bookDownloadAction } from './bookDownloadAction'
import { type Book, type BookDownload, type BookState, isStored, shortTitle } from './books'
import { percentOf } from './downloads'
import { formatDuration, formatSize } from './format'
import { CheckIcon, PauseIcon, PlayIcon } from './Icons'
import { usePresence } from './motion'
import type { SwipedRow } from './swipeRow'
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

/** How a book's download is going, or what is wrong with it. Null for none, or a complete, current copy. */
function downloadStatus(file: BookDownload | undefined): string | null {
  if (!file) return null
  if (file.status === 'downloading') {
    return `Downloading ${file.total ? `${percentOf(file.bytes, file.total)}%` : formatSize(file.bytes)}`
  }
  if (!file.current) return 'Recording has changed'
  switch (file.status) {
    case 'interrupted':
      return 'Download interrupted'
    case 'failed':
      return 'Download failed'
    case 'lost':
      return 'Download no longer on this device'
    case 'downloaded':
      return null
  }
}

/**
 * One book in a list. Its ring plays or pauses it there, and the rest of the
 * row opens it. A finished book's ring is only a mark, part of what opens it.
 * Swiped left, it uncovers what can be done about its download, if anything.
 */
export function BookRow({ book, shelf, actions, swiped, onSwipeDone }: {
  book: Book
  shelf: Books
  actions: BookActions
  swiped: SwipedRow['phase'] | undefined
  /** What the swipe uncovered has been tapped. */
  onSwipeDone: () => void
}) {
  const file = useBookDownloadState(shelf).files.get(book.id)
  const place = shelf.places.get(book.id)
  const title = shortTitle(book)
  const downloaded = isStored(file)
  const unavailable = !shelf.online && !downloaded
  const playing = actions.playingId === book.id
  const amount = amountOf(book, place)
  const finished = book.supported && place?.finished === true
  const downloading = downloadStatus(file)
  const downloadAction = bookDownloadAction(book, file)

  let status = amount ?? 'Unknown duration'
  if (!book.supported) status = 'Unsupported recording'
  else if (downloading) status = downloading
  else if (unavailable) status = 'Not available offline'
  else if (finished) status = 'Finished'

  const play = `${playing ? 'Pause' : 'Play'} ${title}`
  return (
    <li className="book-row" data-swipe={downloadAction ? book.id : undefined} data-swiped={swiped}>
      <div className="book-card">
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
            aria-label={amount === null ? play : `${play}, ${amount}`}
            disabled={unavailable && !playing}
            onClick={() => (playing ? actions.onPause() : actions.onPlay(book))}
          >
            <Ring share={shareHeard(book, place)} />
            {playing ? <PauseIcon size={18} /> : <PlayIcon size={18} />}
          </button>
        )}
      </div>
      {downloadAction && (
        <DownloadAction
          action={downloadAction}
          title={title}
          swiped={swiped}
          onAct={() => {
            onSwipeDone()
            if (downloadAction.removes) shelf.removeDownload(book)
            else shelf.download(book)
          }}
        />
      )}
      {/* Apart from the row's button, whose text isn't announced as it changes. */}
      {book.supported && file?.status === 'failed' && file.current && <p className="visually-hidden" role="alert">Download failed: {title}</p>}
    </li>
  )
}

/**
 * What can be done about a book's download. It lies behind the row for a swipe
 * to uncover, and is otherwise out of sight until focused, so that nobody
 * needs the swipe.
 */
function DownloadAction({ action, title, swiped, onAct }: {
  action: BookDownloadAction
  title: string
  swiped: SwipedRow['phase'] | undefined
  onAct: () => void
}) {
  // Still there as the row slides back over it.
  const { present: behind } = usePresence(swiped !== undefined)
  return (
    <button
      type="button"
      className={`book-action${behind ? ' behind' : ''}${action.deletes ? ' deletes' : ''}`}
      data-uncovered={swiped === 'open' || undefined}
      aria-label={action.name(title)}
      onClick={onAct}
    >
      {action.label}
    </button>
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
