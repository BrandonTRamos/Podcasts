import type { ReactNode } from 'react'

const Dot = () => <span className="mini-dot"> · </span>

/**
 * The mini player's second line when the length is known: the show, or a
 * book's chapter and author, then the playback mode, then the time left. Only
 * the first gives way. What can't fit beside it moves to a line below.
 */
export function MiniLine({ source, mode, children }: { source: string | null; mode: string | null; children: ReactNode }) {
  const name = source && <span className="mini-source">{source}</span>
  return (
    <span className="mini-player-podcast mini-left">
      <span className="mini-left-parts">
        {mode ? (
          <span className="mini-group">
            {name}
            {name && <Dot />}
            <span className="mini-mode">{mode}</span>
          </span>
        ) : name}
        <span className="mini-part">
          {(name || mode) && <Dot />}
          {children}
        </span>
      </span>
    </span>
  )
}
