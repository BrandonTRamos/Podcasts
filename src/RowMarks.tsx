import { DownloadedIcon, QueueIcon } from './Icons'

/** The marks under a row's title. Their icons are decoration: the words are what assistive technology reads. */

/** What the row is for is stored on this device. */
export function DownloadedMark() {
  return (
    <>
      <span className="row-mark-downloaded"><DownloadedIcon size={14} /></span>
      <span className="visually-hidden">Downloaded</span>{' '}
    </>
  )
}

/** The episode waits in the queue. */
export function QueuedMark() {
  return (
    <span className="row-mark-queued">
      <QueueIcon size={14} />
      Queued
    </span>
  )
}
