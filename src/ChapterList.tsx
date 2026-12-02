import { useEffect, useRef, useState } from 'react'
import { chapterIndexAt } from './chapters'
import type { Chapter } from './services'
import { ExternalLink } from './ExternalLink'
import { pictureAddress, shortAddress, webAddress } from './webAddresses'
import { formatClock, formatDuration } from './format'

/**
 * Every chapter of the episode, over the screen, each with its start and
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
  position,
  disabled,
  onChoose,
  onClose,
}: {
  /** The chapters in use, in the order they play. */
  chapters: Chapter[]
  /** The file's length, or null while it isn't known. */
  duration: number | null
  position: number
  /** While the file has failed, no chapter can be chosen. */
  disabled: boolean
  onChoose: (chapter: Chapter) => void
  onClose: () => void
}) {
  useEffect(() => {
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', closeOnEscape)
    return () => document.removeEventListener('keydown', closeOnEscape)
  }, [onClose])

  // Focus, and so the browser's scroll, goes to the chapter playing as the list opens.
  const list = useRef<HTMLOListElement>(null)
  useEffect(() => {
    const rows = list.current
    ;(rows?.querySelector<HTMLButtonElement>('[aria-current="true"]') ?? rows?.querySelector('button'))?.focus()
  }, [])

  const playing = chapterIndexAt(chapters, position)

  return (
    <div className="dialog-backdrop" onClick={(event) => event.target === event.currentTarget && onClose()}>
      <section
        className="dialog chapter-list-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="chapter-list-title"
      >
        <h2 id="chapter-list-title">Chapters</h2>
        <ol className="chapter-list" ref={list}>
          {chapters.map((chapter, i) => {
            const end = chapters[i + 1]?.start ?? duration
            const length = end === null ? null : formatDuration(end - chapter.start)
            const start = formatClock(chapter.start)
            const picture = pictureAddress(chapter.picture)
            const link = webAddress(chapter.link)
            return (
              <li key={`${chapter.start}-${i}`} className="chapter-list-item">
                <button
                  type="button"
                  className="plain chapter-row"
                  aria-current={i === playing ? 'true' : undefined}
                  disabled={disabled}
                  aria-label={`${chapter.title}, starts at ${start}${length === null ? '' : `, ${length} long`}`}
                  onClick={() => onChoose(chapter)}
                >
                  {picture && <ChapterPicture key={picture} src={picture} />}
                  <span className="chapter-row-text">
                    <span className="chapter-row-title">{chapter.title}</span>
                    <span className="chapter-row-times">{length === null ? start : `${start} · ${length}`}</span>
                  </span>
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
        <div className="dialog-actions">
          <button type="button" onClick={onClose}>
            Close
          </button>
        </div>
      </section>
    </div>
  )
}

/** A chapter's picture, small, fetched with no referrer. One that fails to load leaves nothing in its place. */
function ChapterPicture({ src }: { src: string }) {
  const [failed, setFailed] = useState(false)
  if (failed) return null
  return <img className="chapter-row-picture" src={src} alt="" referrerPolicy="no-referrer" onError={() => setFailed(true)} />
}
