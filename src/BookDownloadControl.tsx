import { type Book, canDownload, shortTitle } from './books'
import { DownloadControl } from './DownloadControl'
import { useBookDownloadState } from './useBookDownloads'
import type { Books } from './useBooks'

export function BookDownloadControl({ shelf, book, title = shortTitle(book), manage = false }: {
  shelf: Books
  book: Book
  title?: string
  manage?: boolean
}) {
  const { files } = useBookDownloadState(shelf)
  const file = files.get(book.id)
  const downloadable = canDownload(book)
  if (!file && !downloadable) return null
  const canRemove = file && (manage || file.status === 'downloading' || file.status === 'interrupted' || !file.current || (!downloadable && file.status !== 'downloaded'))
  return (
    <div className="book-download" role="group" aria-label={`Download options for ${title}`}>
      {file && !file.current && <p>This recording has changed or left the library.</p>}
      <DownloadControl
        book
        download={file ?? { status: 'none' }}
        onDownload={file?.current === false || !downloadable ? undefined : () => shelf.download(book)}
        onRemove={canRemove ? () => shelf.removeDownload(book) : undefined}
      />
    </div>
  )
}
