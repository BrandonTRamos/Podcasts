import { type ReactNode, useContext } from 'react'
import { TimestampControlsContext } from './timestampContext'

export function TimestampButton({ seconds, label, children }: { seconds: number; label: string; children: ReactNode }) {
  const controls = useContext(TimestampControlsContext)
  return (
    <button
      type="button"
      className="show-notes-timestamp"
      aria-label={`Seek to ${label}`}
      disabled={controls?.disabled ?? true}
      onClick={() => controls?.onSeek(seconds)}
    >
      {children}
    </button>
  )
}
