import { type CSSProperties, useMemo } from 'react'
import type { Chapter } from './services'

/**
 * What the seek bar looks like: a segment for each chapter, filled as far as
 * is heard. It is only drawn. The slider over it, whose own track is clear, is
 * what is dragged and read out. Places are shares of the bar's length, and the
 * CSS works out the rest, so moving on changes one value.
 */
export function SeekSegments({ chapters, length, at }: {
  /** Empty for one unbroken bar. */
  chapters: Chapter[]
  /** The length the bar stands for, or null while it isn't known. */
  length: number | null
  at: number
}) {
  const segments = useMemo(() => {
    const starts = length ? chapters.map(({ start }) => start / length).filter((start) => start > 0 && start < 1) : []
    return [0, ...starts].map((from, index) => (
      <span key={from} style={{ '--from': from, '--to': starts[index] ?? 1 } as CSSProperties} />
    ))
  }, [chapters, length])
  const share = length ? Math.min(1, Math.max(0, at / length)) : 0
  return (
    <span className="seek-segments" aria-hidden="true" style={{ '--at': share } as CSSProperties}>
      {segments}
    </span>
  )
}
