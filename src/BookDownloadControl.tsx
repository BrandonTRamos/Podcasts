import { type Book, shortTitle } from './books'
import { DownloadControl } from './DownloadControl'
import { useBookDownloadState } from './useBookDownloads'
import type { Books } from './useBooks'

export function BookDownloadControl({ shelf, book, manage = false }: { shelf: Books; book: Book; manage?: boolean }) {
  const { files } = useBookDownloadState(shelf)
  const file = files.get(book.id)
  if (!file && (!book.supported || book.downloadable === false)) return null
  const canRemove = file && (manage || file.status === 'downloading' || file.status === 'interrupted' || !file.current)
  return (
    <div className="book-download" role="group" aria-label={`Download options for ${shortTitle(book)}`}>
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
