import type { ReactNode } from 'react'

/**
 * What a list on its way will look like: rows with a cover and a ring, rows
 * with no cover, search results, a grid of covers, or lines of text.
 */
export type LoadingShape = 'covers' | 'rows' | 'results' | 'grid' | 'text'

const PLACES: Record<LoadingShape, number> = { covers: 4, rows: 4, results: 5, grid: 6, text: 3 }

/**
 * Says that something on the screen is still on its way. While one shows, a
 * listener coming back to the screen may yet be taken further down it, to
 * where they were (see `ScreenStage`).
 *
 * Given the `shape` of a list, it holds a few places in that shape, and only
 * assistive technology has its words.
 */
export function Loading({ children = 'Loading…', role, shape }: { children?: ReactNode; role?: 'status'; shape?: LoadingShape }) {
  if (!shape) {
    return (
      <p data-loading role={role}>
        {children}
      </p>
    )
  }
  return (
    <div className="loading-list" data-loading data-shape={shape} role={role}>
      <span className="visually-hidden">{children}</span>
      {Array.from({ length: PLACES[shape] }, (_, i) => (
        <span key={i} className="loading-place" aria-hidden="true">
          <span />
          <span />
          <span />
        </span>
      ))}
    </div>
  )
}
