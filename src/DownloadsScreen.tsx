import { memo } from 'react'
import { BookCover } from './BookCover'
import { BookDownloadControl } from './BookDownloadControl'
import { type Book, shortTitle } from './books'
import { useBookDownloadState } from './useBookDownloads'
import type { Books } from './useBooks'
import { DownloadControl } from './DownloadControl'
import { useDownloadUpdates } from './downloads'
import { EmptyState } from './EmptyState'
import { AdFreeBadge, type EpisodeActions, ShowNotesButton } from './EpisodeRow'
import { adFreeStatus, type AdFree } from './preparedEpisodes'
import { PodcastArtwork } from './ScreenHeader'
import { formatSize } from './format'
import type { Episode, StoredDownload } from './services'

/**
 * What is stored on this device, and how much room it takes: downloads
 * running or interrupted, which can be cancelled; finished ones, which can be
 * played or deleted; and those the device has cleared since, which can be
 * downloaded again or dismissed.
 */
export function DownloadsScreen({ actions, onRemove, shelf, onOpenBook }: {
  shelf: Books
  onOpenBook: (book: Book, play: boolean) => void
  actions: EpisodeActions
  /** Deletes what is stored of it, cancelling its download if running, and forgets it. */
  onRemove: (episodeId: string) => void
}) {
  useDownloadUpdates(actions.downloads)
  const { files: bookFiles, downloadProblem } = useBookDownloadState(shelf)
  const downloads = actions.downloads.list()
  const downloading: StoredDownload[] = []
  const downloaded: StoredDownload[] = []
  const lost: StoredDownload[] = []
  const books = [...bookFiles.values()]
  let used = 0
  for (const file of books) {
    if (file.status !== 'lost' && file.status !== 'failed') used += file.bytes
  }
  for (const download of downloads) {
    const { state } = download
    if (state.status === 'lost') lost.push(download)
    else {
      used += state.bytes
      if (state.status === 'downloaded') downloaded.push(download)
      else downloading.push(download)
    }
  }

  function section(title: string, label: string, files: StoredDownload[], hint?: string) {
    if (!files.length) return null
    return (
      <section className="tray">
        <h2>{title}</h2>
        {hint && <p>{hint}</p>}
        <ul className="downloads-list" aria-label={label}>
          {files.map(({ episodeId, episode, state }) => (
            <EpisodeDownload key={episodeId} episodeId={episodeId} episode={episode} state={state}
              actions={actions} onRemove={onRemove} adFree={adFreeStatus(actions.prepared, episodeId, state)} />
          ))}
        </ul>
      </section>
    )
  }

  return (
    <main className="downloads">
      <div className="tray">
        <h1>Downloads</h1>
        {downloads.length === 0 && !books.length ? (
          <EmptyState action={{ label: 'Go to Latest', to: 'latest' }}>Nothing is downloaded to this device.</EmptyState>
        ) : (
          <p className="downloads-used">{formatSize(used)} used on this device</p>
        )}
      </div>

      {downloadProblem && <p role="alert">{downloadProblem}</p>}
      {books.length > 0 && (
        <section className="tray">
          <h2>Audiobooks</h2>
          <ul className="downloads-list" aria-label="Audiobook downloads">
            {books.map(({ book, current, status }) => (
              <BookFile key={book.id} book={book} playable={current && status === 'downloaded'}
                shelf={shelf} onOpenBook={onOpenBook} />
            ))}
          </ul>
        </section>
      )}
      {section('Downloading', 'Downloads in progress', downloading)}
      {section('Downloaded', 'Downloaded episodes', downloaded)}
      {section(
        'Lost', 'Lost downloads', lost,
        'These were downloaded, but this device has since cleared them, most likely to free space.',
      )}
    </main>
  )
}

/** The totals change with every delivery. Unchanged rows keep their controls and covers. */
const EpisodeDownload = memo(function EpisodeDownload({ episodeId, episode, state, actions, onRemove, adFree }:
  StoredDownload & { actions: EpisodeActions; onRemove: (episodeId: string) => void; adFree?: AdFree }) {
  return (
    <li className="list-row">
      <DownloadHeading episode={episode} actions={actions} playable={state.status === 'downloaded'} adFree={adFree} />
      <DownloadControl
        download={state}
        onDownload={episode ? () => actions.downloads.download(episode) : undefined}
        onRemove={() => onRemove(episodeId)}
      />
    </li>
  )
})

const BookFile = memo(function BookFile({ book, playable, shelf, onOpenBook }: {
  book: Book
  playable: boolean
  shelf: Books
  onOpenBook: (book: Book, play: boolean) => void
}) {
  return (
    <li className="list-row">
      <div className="cover-heading">
        <BookCover lazy book={book} covers={shelf.covers} size="mini" />
        <div>
          <h3>
            {playable ? (
              <button type="button" className="plain" onClick={() => onOpenBook(book, true)}>
                {shortTitle(book)}
              </button>
            ) : shortTitle(book)}
          </h3>
          <p className="episode-meta">{book.author}</p>
        </div>
      </div>
      <BookDownloadControl shelf={shelf} book={book} manage />
    </li>
  )
})

function DownloadHeading({ episode, actions, playable, adFree }: {
  episode: Episode | null
  actions: EpisodeActions
  playable: boolean
  adFree?: AdFree
}) {
  const podcast = episode && actions.podcastOf(episode.podcastId)
  return (
    <div className="cover-heading">
      <PodcastArtwork podcastId={podcast?.id} title={podcast?.title} url={podcast?.artworkUrl ?? null} />
      <div>
        <h3>
          {episode && playable ? (
            <button type="button" className="plain" onClick={() => actions.onPlay(episode)}>
              {episode.title}
            </button>
          ) : (
            (episode?.title ?? 'Unknown episode')
          )}
        </h3>
        {(podcast || adFree) && (
          <p className="episode-meta">
            {podcast?.title}
            {podcast && adFree && ' · '}
            {adFree && <AdFreeBadge status={adFree} />}
          </p>
        )}
      </div>
      {episode && <ShowNotesButton episode={episode} onOpen={actions.onOpen} />}
    </div>
  )
}
