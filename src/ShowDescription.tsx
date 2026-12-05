import { useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { sanitiseMarkup } from './sanitiseMarkup'

/** Fallback thresholds when layout dimensions aren't available (e.g. jsdom). */
const CLAMP_CHAR_THRESHOLD = 180
const CLAMP_LINE_THRESHOLD = 3

/**
 * A podcast's show description, sanitised with the same untrusted HTML/text
 * pipeline as episode show notes (without timestamp seek buttons) and clamped
 * to a few lines with a `More` / `Less` toggle when truncated. Renders nothing
 * when absent or empty after sanitisation.
 */
export function ShowDescription({ description }: { description: string | null | undefined }) {
  const bodyId = useId()
  const bodyRef = useRef<HTMLDivElement>(null)
  const [expandedFor, setExpandedFor] = useState<string | null>(null)
  const [measured, setMeasured] = useState<{ description: string; overflows: boolean } | null>(null)

  const rendered = useMemo(() => (description ? sanitiseMarkup(description) : null), [description])
  const expanded = description != null && expandedFor === description

  useLayoutEffect(() => {
    if (!description || !rendered?.hasText || expanded) return
    const element = bodyRef.current
    if (!element) return
    const measure = () => {
      if (element.clientHeight > 0) {
        setMeasured({ description, overflows: element.scrollHeight > element.clientHeight + 1 })
      }
    }
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [description, rendered?.hasText, expanded])

  if (!description || !rendered?.hasText) return null

  const lines = rendered.plainText.split('\n').filter((line) => line.trim() !== '').length
  const heuristicOverflow = rendered.plainText.length > CLAMP_CHAR_THRESHOLD || lines > CLAMP_LINE_THRESHOLD
  const truncated = (measured?.description === description ? measured.overflows : null) ?? heuristicOverflow

  return (
    <section aria-label="Show description" className="show-description">
      <div
        ref={bodyRef}
        id={bodyId}
        className={[
          'show-description-body',
          rendered.keepLineBreaks && 'show-notes-line-breaks',
          !expanded && 'clamped',
        ]
          .filter(Boolean)
          .join(' ')}
      >
        {rendered.content}
      </div>
      {truncated && (
        <button
          type="button"
          className="plain show-description-toggle"
          aria-expanded={expanded}
          aria-controls={bodyId}
          onClick={() => setExpandedFor(expanded ? null : description)}
        >
          {expanded ? 'Less' : 'More'}
        </button>
      )}
    </section>
  )
}
