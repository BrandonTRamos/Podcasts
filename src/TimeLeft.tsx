import { useLayoutEffect, useRef } from 'react'
import { formatDuration } from './format'
import type { Player } from './services'

/**
 * How much is left of what is loaded: "30 min left". As `HeardLine` moves in
 * place, so do these words change in place: the clock commits nothing in
 * React while it plays.
 */
export function TimeLeft({ player, position, duration }: { player: Pick<Player, 'subscribe'>; position: () => number; duration: number }) {
  const words = useRef<HTMLSpanElement>(null)

  useLayoutEffect(() => {
    const shown = words.current
    if (!shown) return
    const tell = () => {
      const left = `${formatDuration(Math.max(0, duration - position()))} left`
      if (shown.textContent !== left) shown.textContent = left
    }
    tell()
    return player.subscribe(tell)
  }, [player, position, duration])

  return <span ref={words} className="time-left" />
}
