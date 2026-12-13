import { useEffect, useRef, useState } from 'react'
import { Dialog, DialogActions } from './Dialog'
import type { Chapter } from './services'
import { ExternalLink } from './ExternalLink'
import { pictureAddress, shortAddress, webAddress } from './webAddresses'
import { formatClock, formatDuration } from './format'

/**
 * Every chapter of the recording, over the screen, each with its start and
 * length, and the one playing marked. It opens on that one, or on the first
 * before any plays. Choosing one goes to its start. Close, Escape and a tap outside it
 * close it without going anywhere.
 *
 * A chapter's picture shows small in its row, and its link beside the
 * button that goes to it: both only when they are web addresses.
 */
export function ChapterListDialog({
  chapters,
  duration,
  playing,
  exactLengths: isBook,
  disabled,
  onChoose,
  onClose,
}: {
  /** The chapters in use, in the order they play. */
  chapters: Chapter[]
  /** The file's length, or null while it isn't known. */
  duration: number | null
  playing: number
  /** Books show exact clock lengths in a separate column. */
  exactLengths: boolean
  /** While the file has failed, no chapter can be chosen. */
  disabled: boolean
  onChoose: (chapter: Chapter) => void
  onClose: () => void
}) {
  // Focus, and so the browser's scroll, goes to the chapter playing as the list opens.
  const list = useRef<HTMLOListElement>(null)
  const formatLength = isBook ? formatClock : formatDuration
  useEffect(() => {
    const rows = list.current
    ;(rows?.querySelector<HTMLButtonElement>('[aria-current="true"]') ?? rows?.querySelector('button'))?.focus()
  }, [])

  return (
    <Dialog
      id="chapter-list-title"
      title="Chapters"
      className={isBook ? 'dialog book-chapters' : 'dialog chapter-list-dialog'}
      onClose={onClose}
    >
      {isBook && (
        <>
          <DialogActions onClose={onClose} cancel="Close" />
          <div className="book-chapter-headings" aria-hidden="true">
            <span>Title</span>
            <span>Start</span>
            <span>Length</span>
          </div>
        </>
      )}
      <ol className="chapter-list" ref={list}>
        {chapters.map((chapter, i) => {
          const end = chapters[i + 1]?.start ?? duration
          const length = end === null ? null : formatLength(end - chapter.start)
          const start = formatClock(chapter.start)
          const picture = !isBook && pictureAddress(chapter.picture)
          const link = !isBook && webAddress(chapter.link)
          return (
            <li key={`${chapter.start}-${i}`} className="chapter-list-item">
              <button
                type="button"
                className={isBook ? 'plain book-chapter' : 'plain chapter-row'}
                aria-current={i === playing ? 'true' : undefined}
                disabled={disabled}
                aria-label={`${chapter.title}, starts at ${start}${length === null ? '' : `, ${length} long`}`}
                onClick={() => onChoose(chapter)}
              >
                {isBook ? (
                  <>
                    <span>{chapter.title}</span>
                    <span>{start}</span>
                    <span>{length ?? '—'}</span>
                  </>
                ) : (
                  <>
                    {picture && <ChapterPicture key={picture} src={picture} />}
                    <span className="chapter-row-text">
                      <span className="chapter-row-title">{chapter.title}</span>
                      <span className="chapter-row-times">{length === null ? start : `${start} · ${length}`}</span>
                    </span>
                  </>
                )}
              </button>
              {link && (
                <ExternalLink href={link} className="chapter-row-link" aria-label={`${shortAddress(link)}, ${chapter.title}’s link`}>
                  {shortAddress(link)}
                </ExternalLink>
              )}
            </li>
          )
        })}
      </ol>
      {!isBook && <DialogActions onClose={onClose} cancel="Close" />}
    </Dialog>
  )
}

/** A chapter's picture, small, fetched with no referrer. One that fails to load leaves nothing in its place. */
function ChapterPicture({ src }: { src: string }) {
  const [failed, setFailed] = useState(false)
  if (failed) return null
  return <img className="chapter-row-picture" src={src} alt="" referrerPolicy="no-referrer" onError={() => setFailed(true)} />
}
