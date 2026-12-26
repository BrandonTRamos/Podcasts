import { percentOf } from './downloads'
import { formatSize } from './format'
import type { DownloadFailure, DownloadState } from './services'

const failureMessages: Record<DownloadFailure, string> = {
  unavailable: 'This episode couldn’t be downloaded: its publisher’s host didn’t send the file.',
  noSpace: 'Not enough space on this device to download this episode.',
  other: 'This episode couldn’t be downloaded.',
}

const bookFailures: Record<DownloadFailure, string> = {
  unavailable: 'Audiobookshelf didn’t send the complete recording.',
  noSpace: 'Not enough space on this device to download this audiobook.',
  other: 'This audiobook couldn’t be downloaded.',
}

const downloadLabels: Partial<Record<DownloadState['status'], string>> = {
  none: 'Download',
  interrupted: 'Resume download',
  lost: 'Download again',
  failed: 'Try again',
}

/** Downloads offers removal and shows file sizes. Elsewhere a stored copy gets a badge, and `onCancel` only stops one running. */
export function DownloadControl({ download, onDownload, onRemove, onCancel, book = false }: {
  book?: boolean
  download: DownloadState
  onDownload?: () => void
  onRemove?: () => void
  onCancel?: () => void
}) {
  const { status } = download
  const label = downloadLabels[status]
  return (
    <div className="episode-download">
      {(status === 'downloading' || status === 'interrupted') && (
        <DownloadProgress bytes={download.bytes} total={download.total} />
      )}
      {status === 'interrupted' && (download.unavailable
        ? <p role="alert">This recording is unavailable. Try again later or cancel it in Downloads and download the episode again.</p>
        : <span>Download interrupted</span>)}
      {status === 'downloaded' && (onRemove ? <span>{formatSize(download.bytes)}</span> : <DownloadedBadge />)}
      {status === 'lost' && !onRemove && (
        <p className="episode-download-lost">This {book ? 'audiobook' : 'episode'}’s download is no longer on this device.</p>
      )}
      {status === 'failed' && <p role="alert">{(book ? bookFailures : failureMessages)[download.reason]}</p>}
      {label && onDownload && <button type="button" onClick={onDownload}>{label}</button>}
      {onCancel && status === 'downloading' && (
        <button type="button" className="cancel-download" onClick={onCancel}>Cancel download</button>
      )}
      {onRemove && (
        <button type="button" onClick={onRemove}>
          {status === 'lost' || status === 'failed' ? 'Dismiss' : status === 'downloaded' ? 'Delete download' : 'Cancel download'}
        </button>
      )}
    </div>
  )
}

/** Unknown size gets an indeterminate progress bar and the bytes so far. */
function DownloadProgress({ bytes, total }: { bytes: number; total: number | null }) {
  return (
    <span className="download-progress">
      <progress aria-label="Download progress" max={total || undefined} value={total ? Math.min(bytes, total) : undefined} />
      <span>{total ? `${percentOf(bytes, total)}%` : formatSize(bytes)}</span>
    </span>
  )
}

/** Marks an episode whose whole file is stored on this device. */
export function DownloadedBadge() {
  return <span className="episode-downloaded">Downloaded</span>
}
