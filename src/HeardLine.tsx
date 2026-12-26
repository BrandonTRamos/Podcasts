import { useLayoutEffect, useRef } from 'react'
import type { Player } from './services'

/**
 * The share heard, as a line along the foot of the mini player. Decoration, so
 * assistive technology skips it. The line is moved in place: drawing it with
 * React on each tick would have the app keep committing while it plays.
 */
export function HeardLine({ player, position, duration }: { player: Player; position: () => number; duration: number }) {
  const line = useRef<HTMLProgressElement>(null)

  useLayoutEffect(() => {
    const move = () => {
      if (line.current) line.current.value = position()
    }
    move()
    return player.subscribe(move)
  }, [player, position, duration])

  return (
    <span className="heard-line" aria-hidden="true">
      <progress ref={line} max={duration} />
    </span>
  )
}
