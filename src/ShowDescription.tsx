import { useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { animates } from './motion'
import { sanitiseMarkup } from './sanitiseMarkup'

/** Fallback thresholds when layout dimensions aren't available (e.g. jsdom). */
const CLAMP_CHAR_THRESHOLD = 180
const CLAMP_LINE_THRESHOLD = 3

/**
 * A podcast's show description, sanitised with the same untrusted HTML/text
 * pipeline as episode show notes (without timestamp seek buttons). Long text
 * starts expanded in the details sheet and collapsed on the preview screen.
 * Renders nothing when absent or empty after sanitisation.
 */
export function ShowDescription({ description, initiallyExpanded = false }: {
  description: string | null | undefined
  initiallyExpanded?: boolean
}) {
  const bodyId = useId()
  const bodyRef = useRef<HTMLDivElement>(null)
  const heightBeforeToggle = useRef<number | null>(null)
  const [expandedFor, setExpandedFor] = useState<string | null>(initiallyExpanded ? description ?? null : null)
  const [measured, setMeasured] = useState<{ description: string; overflows: boolean } | null>(null)

  const rendered = useMemo(() => (description ? sanitiseMarkup(description) : null), [description])
  const expanded = description != null && expandedFor === description

  // Smoothly unfold or fold the description height when toggling More / Less.
  useLayoutEffect(() => {
    const from = heightBeforeToggle.current
    heightBeforeToggle.current = null
    const element = bodyRef.current
    if (from === null || !element || !animates()) return
    const to = element.getBoundingClientRect().height
    if (Math.abs(to - from) < 1) return
    element.animate(
      [
        { height: `${from}px`, overflow: 'hidden' },
        { height: `${to}px`, overflow: 'hidden' },
      ],
      { duration: 240, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' },
    )
  }, [expanded])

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
          onClick={() => {
            if (bodyRef.current) heightBeforeToggle.current = bodyRef.current.getBoundingClientRect().height
            setExpandedFor(expanded ? null : description)
          }}
        >
          {expanded ? 'Less' : 'More'}
        </button>
      )}
    </section>
  )
}
