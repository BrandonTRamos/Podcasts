import { useLayoutEffect, useRef } from 'react'
import type { Player } from './services'

/**
 * The share heard, as a line along the foot of the mini player. Decoration, so
 * assistive technology skips it. The line is moved in place: drawing it with
 * React on each tick would have the app keep committing while it plays.
 */
export function HeardLine({ player, position, duration }: { player: Pick<Player, 'subscribe'>; position: () => number; duration: number }) {
  const line = useRef<HTMLProgressElement>(null)

  useLayoutEffect(() => {
    const bar = line.current
    if (!bar) return
    let width = 0
    let pixels = 0
    let previous = -1
    let painted = -1
    const move = () => {
      const seconds = position()
      const edge = pixels ? Math.round(seconds / duration * pixels) : seconds
      // The line is purely decorative. Keep the exact player position, but
      // only repaint when the edge moves a device pixel, on rewind or at EOF.
      if (edge !== painted || seconds < previous || (seconds >= duration && previous < duration)) {
        bar.value = seconds
        painted = edge
      }
      previous = seconds
    }
    const resize = () => {
      pixels = width * window.devicePixelRatio * (window.visualViewport?.scale ?? 1)
      painted = -1
      move()
    }
    const sizes = typeof ResizeObserver !== 'undefined' && new ResizeObserver(([entry]) => {
      width = entry.contentRect.width
      resize()
    })
    window.visualViewport?.addEventListener('resize', resize)
    if (sizes) sizes.observe(bar)
    move()
    const stop = player.subscribe(move)
    return () => {
      window.visualViewport?.removeEventListener('resize', resize)
      if (sizes) sizes.disconnect()
      stop()
    }
  }, [player, position, duration])

  return (
    <span className="heard-line" aria-hidden="true">
      <progress ref={line} max={duration} />
    </span>
  )
}
