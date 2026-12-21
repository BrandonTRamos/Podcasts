import type { ReactNode } from 'react'

/**
 * Says that something on the screen is still on its way. While one shows, a
 * listener coming back to the screen may yet be taken further down it, to
 * where they were (see `ScreenStage`).
 */
export function Loading({ children = 'Loading…', role }: { children?: ReactNode; role?: 'status' }) {
  return (
    <p data-loading role={role}>
      {children}
    </p>
  )
}
